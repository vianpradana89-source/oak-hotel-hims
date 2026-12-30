// backend/src/index.ts
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { Pool } from 'pg';
import { createPostgresRealtimeBus } from './infrastructure/realtime/postgresRealtimeBus';
import { generateBid } from './utils/bid';
import { initializeDatabase, ensureBookingCreateRequestsSchema, ensureInventoryTahapAR1Schema } from './db/schema_v3';
import { createRoomCategoriesRouter } from './domains/roomMaster/roomCategoriesRouter';
import { createRoomTypesRouter } from './domains/roomMaster/roomTypesRouter';
import { createRoomsRouter } from './domains/roomMaster/roomsRouter';
import { createReportsRouter } from './domains/reports/reportsRouter';
import { createRoomOperationalBlocksRouter } from './domains/roomBlocks/roomOperationalBlocksRouter';
import { createGuestsRouter, createReservationGuestsRouter } from './domains/guests/guestsRouter';
import { createGuestCommunicationRouter } from './domains/guests/guestCommunicationRouter';
import { normalizeDigitsOnly, syncPrimaryGuestFromReservation } from './domains/guests/guestService';
import { triggerAutoCheckinWelcomeIfEnabled } from './domains/guests/waGatewayService';
import { createPropertiesRouter } from './domains/properties/propertiesRouter';
import { createPropertyBrandingRouter } from './domains/propertyBranding/propertyBrandingRouter';
import { parsePropertyId, assertRoomBelongsToProperty } from './domains/roomMaster/roomMasterService';
import {
  applyCancellationInventoryPlan,
  buildLegacyPreLedgerCancellationAudit,
  planReservationCancellationInventory
} from './domains/reservations/cancellationInventoryPolicy';
import {
  CanonicalAvailabilityKey,
  CanonicalAvailabilityRow,
  canonicalAvailabilityKey,
  lockCanonicalAvailabilityRows,
  mutateCanonicalAvailabilityRow
} from './domains/inventory/canonicalAvailability';
import { reconcileCanonicalAvailability } from './domains/inventory/canonicalReconciliation';
import { addHotelDays, enumerateHotelDates, hotelDateFromInstant, hotelDateKey, normalizeHotelDate } from './utils/hotelDate';
import { DayUseIntervalError, validateDayUseInterval } from './utils/dayUseInterval';
import { payPosOrderCash, payPosOrder, PosSettlementError, POS_SUPPORTED_METHODS, PosMethodSpecificInput } from './domains/pos/posSettlementService';
import { postPosOrderToRoomFolio, PosRoomChargeError } from './domains/pos/posRoomChargeService';
import { resolvePropertyTimezone } from './utils/propertyTimezone';
import {
  listEffectiveArrivalsForDate,
  listEffectiveDeparturesForDate,
  reservationOccupiesTapechartDate,
  toTapechartCellReservation
} from './utils/tapechartReservation';
import {
  PaymentEvidenceType,
  PaymentEvidenceMetadata,
  toEvidenceMetadata
} from './domains/payments/paymentEvidenceTypes';
import {
  getEvidenceFileBuffer,
  saveEvidenceFile,
  saveBookingEvidenceFile,
  deleteEvidenceFile,
  validateEvidenceUpload
} from './domains/payments/evidenceStorageService';
import {
  uploadPaymentEvidence,
  getPaymentEvidences,
  getEvidenceRowById,
  deactivateEvidence,
  recordEvidenceAccessAudit,
  replaceEvidence
} from './domains/payments/paymentEvidenceService';
import {
  evaluateRoomReadiness,
  assertCheckInEligible,
  normalizePhysicalRoomStatus,
  isReadyPhysicalStatus
} from './domains/turnover/turnoverService';
import { evaluatePreCheckinEligibility } from './domains/checkin/checkinGateService';
import type {
  TurnoverState,
  ReadinessReasonCode,
  RoomReadinessInfo,
  CellTurnoverInfo
} from './domains/turnover/turnoverTypes';
import { createHousekeepingRouter } from './domains/housekeeping/housekeepingRouter';
import { ensureDirtyRoomCleaningTask, ensureCheckoutRoomCleaningTask, getPropertyHousekeepingSettings } from './domains/housekeeping/housekeepingService';
import { createAttendanceRouter } from './domains/attendance/attendanceRouter';
import { createHrdRouter } from './domains/hrd/hrdRouter';
import { getComplimentaryEligibleEmployees } from './domains/hrd/hrdService';
import { createEmployeeMobileRouter } from './domains/employeeMobile/employeeMobileRouter';
import { createScheduleRouter } from './domains/schedule/scheduleRouter';
import { createFeatureRouter } from './domains/features/featureRouter';
import { isFeatureEnabled } from './domains/features/featureService';
import { createPaymentCore } from './domains/payments/paymentDomainService';
import {
  createBookingGroupPaymentWithAllocations
} from './domains/payments/bookingGroupPaymentService';
import { createPricingRouter } from './domains/pricing/pricingRouter';
import { calculatePriceQuote, createReservationRateSnapshots } from './domains/pricing/pricingService';
import {
  getBreakfastCatalogItems,
  normalizeBreakfastSelectionItems,
  normalizeBreakfastPackageMeta,
  saveReservationBreakfastSelection,
  syncReservationBreakfastInventoryDeduction,
  syncReservationExtraBreakfastFolio,
  updateBreakfastCatalogOption
} from './domains/reservations/breakfastPackageService';
import {
  CANONICAL_PRICE_QUOTE_FAILED,
  CanonicalPriceQuoteError,
  applyManualOverrideToQuote,
  commercialNetTotal,
  normalizeQuoteToCommercialRoomGross,
  resolveAuthoritativeRoomGross
} from './domains/pricing/bookingPricingAuthority';
import type { PriceQuoteResult } from './domains/pricing/pricingTypes';
import { createStayChargesRouter } from './domains/stayCharges/stayChargesRouter';
import { recalculateReservationFinancials, calculateReservationFinancials, calculateBatchReservationFinancialsMap, calculateHotelCollectibleBalance } from './domains/stayCharges/stayChargesService';
import { createTransactionsRouter } from './domains/transactions/transactionsRouter';
import { createPurchaseSettingsRouter } from './domains/transactions/purchaseSettingsRouter';
import { projectFolioEntryToTransaction, projectPosOrderToTransaction } from './domains/transactions/transactionService';
import { createOtaRouter } from './domains/ota/otaRouter';
import { createIdentityExtractionRouter } from './domains/identity/identityExtractionRouter';
import { createDocumentRouter } from './domains/documents/documentRouter';
import { createPropertyPaymentInstructionsRouter, createPosPaymentConfigRouter } from './domains/propertyPaymentInstructions/propertyPaymentInstructionsRouter';
import { createPosCommunicationSettingsRouter } from './domains/posCommunicationSettings/posCommunicationSettingsRouter';
import { createPosPricingSettingsRouter } from './domains/posPricingSettings/posPricingSettingsRouter';
import { createPropertyRegistrationFormTermsRouter } from './domains/registrationFormTerms/registrationFormTermsRouter';
import { createRegionMasterRouter } from './domains/regionMaster/regionMasterRouter';
import { persistIdentityDocument } from './domains/identity/identityDocumentStorageService';
import { addRoomToBooking } from './domains/reservations/addRoomService';
import { restoreAllReservationEffectsOnCancelOrVoid } from './domains/reservations/reservationCancellationRestoreService';
import { markReservationNoShow } from './domains/reservations/reservationNoShowService';
import {
  createPendingIdentityDocumentUpload,
  resolveAuthoritativeIdentityPropertyId
} from './domains/identity/identityDocumentUploadService';
import { createIdentityCustodyRouter } from './domains/identity/identityCustodyRouter';
import { getHeldIdentityCustodyForCheckout } from './domains/identity/identityCustodyService';
import { createDepositRouter } from './domains/deposits/depositRouter';
import { createUnresolvedGuaranteeRouter } from './domains/guarantees/guaranteeQueueRouter';
import { createFrontOfficeSettingsRouter } from './domains/frontOffice/frontOfficeSettingsRouter';
import { getQuickBookingRules } from './domains/frontOffice/frontOfficeSettingsService';
import { getReservationEditAvailability, getBookingCreateAvailability, previewReservationEdit, executeReservationEdit, executeReservationEditWithPayment } from './domains/reservations/reservationEditService';
import { BookedRepriceError, executeBookedReservationReprice, previewBookedReservationReprice } from './domains/reservations/bookedReservationRepriceService';
import {
  ReservationBillingError,
  allocateBookingPaymentToChildren,
  allocateCommercialDiscount,
  buildBookingGlobalDiscount,
  buildChildReservationBilling,
  hasBookingGlobalDiscountInput,
  hasBookingLevelPaymentInput,
  stayChargeLineGrosses
} from './domains/reservations/reservationBilling';
import { isBookingCreateRequest, buildLegacyBookingCacheKey } from './domains/reservations/bookingCreateHttpService';
import { buildEvidenceDescriptor } from './domains/reservations/bookingCreateContextService';
import { computeBookingCreateFingerprint } from './domains/reservations/bookingCreateRequestService';
import { normalizeBookingPaymentIntent, BookingPaymentIntent } from './domains/reservations/bookingPaymentIntentService';
import {
  evaluateBookingPaymentGates,
  buildOrdinaryPaymentPlan,
  resolveBookingRequestKey,
  convertFileToEvidence,
  validateDpReceiptMethod,
  buildDpReceiptPlan,
  callDpReceiptInBookingTransaction,
  buildDpResultMetadata
} from './domains/reservations/bookingCreatePaymentService';
import {
  prepareExplicitBookingCreateContext,
  readBookingCreateEndpointReplay,
  claimBookingCreateEndpoint,
  finalizeBookingCreateEndpoint,
  type ExplicitBookingCreateContext,
  BOOKING_CREATE_ENDPOINT_FP_VERSION
} from './domains/reservations/bookingCreateEndpointService';
import { receiveDepositInTransaction } from './domains/deposits/depositService';
import { createRoomMoveRouter } from './domains/reservations/roomMoveRouter';
import { createReservationSpecialRequestsRouter } from './domains/reservations/reservationSpecialRequestsRouter';
import { createComplimentaryRouter } from './domains/reservations/complimentaryRouter';
import { normalizeSpecialRequests } from './domains/reservations/reservationSpecialRequests';
import { releaseReservationInventoryForCheckout } from './domains/reservations/roomMoveService';
import { createReservationCheckoutHandler } from './domains/reservations/reservationCheckoutHandler';
import { createPosOrderCreateHandler } from './domains/pos/posOrderCreateHandler';
import { createPosOrderStatusHandler } from './domains/pos/posOrderStatusHandler';
import { createPosOrderDeleteHandler, createPosBatchVoidOpenOrdersHandler } from './domains/pos/posOrderDeleteHandler';
import { createPosOrderDetailHandler } from './domains/pos/posOrderDetailHandler';
import { createPosOrderUpdateHandler } from './domains/pos/posOrderUpdateHandler';
import { createPosReceiptHandler } from './domains/pos/posReceiptHandler';
import {
  buildBookingChildStatusSummary,
  deriveBookingLifecycleStatus,
  buildBookingCompletionAuditPayload,
  getCanonicalReservationDto,
  withReservationHotelDates,
  BookingChildStatusSummary,
} from './domains/reservations/reservationLifecycleHelpers';
import { createSuppliersRouter } from './domains/suppliers/suppliersRouter';
import { createAuthRouter } from './domains/auth/authRouter';
import { requireAuth, onboardingSecurityGuard } from './domains/auth/authMiddleware';
import { isPlatformSuperAdmin, getUserEffectivePermissions } from './domains/auth/authService';
import { seedSuperAdmin } from './domains/auth/authService';
import { createUsersRouter } from './domains/users/usersRouter';
import { createRolePermissionsRouter } from './domains/settings/rolePermissionsRouter';
import { createAccessControlRouter } from './domains/settings/accessControlRouter';
import { createHelpRouter } from './domains/help/helpRouter';
import { createActivityLogRouter } from './domains/activityLogs/activityLogRouter';
import { createActivityLogMiddleware } from './domains/activityLogs/activityLogService';
import { createHppCalculatorRouter } from './domains/pos/hppCalculatorRouter';
import { createOperationalAccessGuard } from './domains/settings/operationalAccessGuard';
import { hasAnyEffectivePermission } from './domains/settings/accessControlService';
import {
  parseProductTypeInput,
  parseProductTypeQueryFilter,
  formatPosMenuItemRow,
  createPosMenuItemPatchHandler,
  createPosMenuItemCreateHandler,
  createPosMenuItemsBulkImportHandler,
  createPosMenuItemDeactivateHandler,
  createPosMenuItemsBulkDeleteHandler,
  MAX_PRODUCT_PHOTO_BYTES,
  createProductPhotoUploadHandler,
  createProductPhotoDeleteHandler,
  createProductPhotoGetHandler,
  SYSTEM_CANONICAL_UNITS,
  fetchPropertyPackagingsByItem,
  createProductPackagingListHandler,
  createProductPackagingCreateHandler,
  createProductPackagingPatchHandler,
  createStockLocationRoomCandidatesHandler,
  createStockLocationListHandler,
  createStockLocationCreateHandler,
  createStockLocationPatchHandler,
  getPropertyCanonicalUnits,
  createCustomUnitsGetHandler,
  createCustomUnitsSaveHandler,
} from './domains/pos/productMasterStage1';

import {
  createStockOpeningBalanceHandler,
  createStockBalancesHandler,
  createPurchaseReceiptHandler,
  createPurchaseReceiptsQueryHandler,
  createStockAdjustmentHandler,
  createStockAdjustmentsQueryHandler,
  createStockAdjustmentReasonsGetHandler,
  createStockAdjustmentReasonsSaveHandler,
  createStockOpnameHandler,
  createStockOpnamesQueryHandler,
  createStockTransferHandler,
  createStockTransfersQueryHandler,
  createStockLedgerHandler,
  createInventoryValuationHandler,
  createOpnameVarianceHandler,
  createGlobalStockMovementsHandler,
  createRemoveZeroStockBalanceHandler,
  createUpdateStockSublocationHandler,
} from './domains/pos/stockInventoryService';
import {
  createPosProductUomsHandler,
  createProductRecipeGetHandler,
  createProductRecipeSaveHandler,
  createProductRecipeDeleteHandler,
  createProductRecipeToggleHandler,
  createRawMaterialsListHandler,
} from './domains/pos/posProductRecipeService';
import {
  createPosSuppliersListHandler,
  createPosSupplierGetHandler,
  createPosSupplierCreateHandler,
  createPosSupplierUpdateHandler,
  createPosSupplierDeleteHandler,
  createPosPurchaseOrdersListHandler,
  createPosPurchaseOrderGetHandler,
  createPosPurchaseOrderCreateHandler,
  createPosPurchaseOrderUpdateHandler,
  createPosPurchaseOrderStatusHandler,
  createPosGoodsReceiptsListHandler,
  createPosGoodsReceiptGetHandler,
  createPosGoodsReceiptCreateHandler,
  createPosGoodsReceiptPostHandler,
  createPosGoodsReceiptDraftUpdateHandler,
  createPosGoodsReceiptCancelHandler,
  createPosPurchaseOrderReceivablePreviewHandler,
  createPosPurchaseTransactionReceivablePreviewHandler,
} from './domains/pos/posPurchaseOrderHandlers';
import {
  createPosRequisitionsListHandler,
  createPosRequisitionCreateHandler,
  createPosRequisitionUpdateHandler,
  createPosRequisitionActionHandler,
  createPosPurchaseOrderHandoverHandler,
  createPosAssetsListHandler,
} from './domains/pos/posRequisitionAndAssetService';
import { createFoodCostHandlers } from './domains/pos/posFoodCostHandlers';
import { createDokuRouter, createPublicRoomOrderAndWebhookRouter } from './domains/doku/dokuRouter';
import { ensureDokuSchema, ensurePosOrderProjectedAndSettled } from './domains/doku/dokuService';


const app: any = express();
const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const isAllowedCorsOrigin = (origin: string): boolean => {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  if (/^https:\/\/.*\.run\.app$/.test(origin)) return true;
  if (/^https:\/\/([a-zA-Z0-9-]+\.)*oaklawang\.com$/.test(origin)) return true;
  return false;
};

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || isAllowedCorsOrigin(origin)) return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  credentials: false,
}));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use((req: any, res: any, next: any) => {
  if (req.method !== 'GET') return next();
  const acceptEncoding = String(req.headers['accept-encoding'] || '').toLowerCase();
  if (!acceptEncoding.includes('gzip')) return next();
  const origJson = res.json.bind(res);
  res.json = (body: any) => {
    try {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return origJson(body);
      }
      const jsonStr = JSON.stringify(body);
      if (!jsonStr || Buffer.byteLength(jsonStr, 'utf8') < 1024) {
        return origJson(body);
      }
      const gz = zlib.gzipSync(Buffer.from(jsonStr, 'utf8'));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding, Origin');
      res.setHeader('Content-Length', String(gz.length));
      return res.end(gz);
    } catch {
      return origJson(body);
    }
  };
  next();
});
app.use(onboardingSecurityGuard);

const uploadDir = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
app.use(
  '/uploads',
  express.static(uploadDir, {
    setHeaders: (res, filePath) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; sandbox"
      );
      const lower = filePath.toLowerCase();
      if (
        !lower.endsWith('.jpg') &&
        !lower.endsWith('.jpeg') &&
        !lower.endsWith('.png') &&
        !lower.endsWith('.webp') &&
        !lower.endsWith('.pdf')
      ) {
        res.setHeader('Content-Disposition', 'attachment');
      }
    },
  })
);

const frontendDist = process.env.FRONTEND_DIST_DIR
  ? path.resolve(process.env.FRONTEND_DIST_DIR)
  : fs.existsSync(path.resolve(__dirname, '../../frontend/dist'))
    ? path.resolve(__dirname, '../../frontend/dist')
    : path.resolve(__dirname, '../frontend/dist');

if (fs.existsSync(frontendDist)) {
  app.use(
    express.static(frontendDist, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
        } else if (filePath.includes(path.sep + 'assets' + path.sep) || filePath.includes('/assets/')) {
          // Hashed static assets produced by Vite (e.g. index-d8f92a.js) are immutable
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
}

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

const quickBookingEvidenceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

const handlePaymentUpload = (req: any, res: any, next: any) => {
  memoryUpload.single('file')(req, res, (err: any) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          status: 'ERROR',
          code: 'FILE_TOO_LARGE',
          message: 'Ukuran file melebihi batas maksimum 10 MB'
        });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({
          status: 'ERROR',
          code: 'UPLOAD_ERROR',
          message: 'Field unggahan bukti pembayaran harus bernama file'
        });
      }
      return res.status(400).json({
        status: 'ERROR',
        code: 'UPLOAD_ERROR',
        message: err.message || 'Error saat memproses file unggahan'
      });
    }
    next();
  });
};

const SAFE_UPLOAD_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req: any, _file: any, cb: (error: Error | null, destination: string) => void) => cb(null, uploadDir),
    filename: (_req: any, file: any, cb: (error: Error | null, filename: string) => void) => {
      const mime = String(file.mimetype || '').toLowerCase();
      const safeExt = SAFE_UPLOAD_MIME_EXT[mime] || '.bin';
      const safeName = `${Date.now()}-${Math.round(Math.random() * 1e9)}${safeExt}`;
      cb(null, safeName);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req: any, file: any, cb: any) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const origExt = path.extname(String(file.originalname || '')).toLowerCase();
    const blockedExts = ['.html', '.htm', '.svg', '.js', '.mjs', '.cjs', '.xhtml', '.xml', '.php', '.sh', '.bat', '.cmd', '.exe'];
    if (blockedExts.includes(origExt)) {
      return cb(new Error('Unsupported file type'));
    }
    if (SAFE_UPLOAD_MIME_EXT[mime]) return cb(null, true);
    cb(new Error('Unsupported file type'));
  }
});


const hasRows = (result: { rowCount?: number | null } | null | undefined): boolean => Number(result?.rowCount ?? 0) > 0;

function parsePositiveInt(value: any): number | null {
  const n = Number(value);
  return Number.isFinite(n) && Number.isInteger(n) && n > 0 ? n : null;
}

function assertPropertyId(bodyOrQuery: any): number {
  const raw = bodyOrQuery?.property_id;
  const propertyId = parsePositiveInt(raw);
  if (propertyId === null) {
    throw { statusCode: 400, code: 'VALIDATION_ERROR', message: 'property_id is required and must be a positive integer' };
  }
  return propertyId;
}

async function assertPropertyExists(pool: any, propertyId: number): Promise<void> {
  const result = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
  if ((result.rowCount ?? 0) === 0) {
    throw { statusCode: 404, code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` };
  }
}

// Property scope guard: user's token property must match requested property,
// unless the user is a platform super admin.
async function assertPropertyScope(req: any, propertyId: number): Promise<void> {
  const tokenPropertyId = Number(req.user?.property_id);
  const isSuperAdmin = req.user?.id ? await isPlatformSuperAdmin(pool, req.user.id) : false;
  if (!isSuperAdmin && tokenPropertyId !== propertyId) {
    throw { statusCode: 403, code: 'PROPERTY_SCOPE_REQUIRED', message: 'Tidak memiliki akses ke properti ini' };
  }
}

async function assertReservationBelongsToProperty(pool: any, reservationId: number, propertyId: number): Promise<void> {
  const result = await pool.query(
    `SELECT res.id, b.property_id AS booking_property_id, r.property_id AS room_property_id
     FROM reservations res
     LEFT JOIN bookings b ON b.id = res.booking_id
     LEFT JOIN rooms r ON r.id = res.room_id
     WHERE res.id = $1`,
    [reservationId]
  );
  if ((result.rowCount ?? 0) === 0) {
    throw { statusCode: 404, code: 'NOT_FOUND', message: `reservation ${reservationId} not found` };
  }
  const row = result.rows[0];
  const effectivePropertyId = row.booking_property_id ?? row.room_property_id;
  if (effectivePropertyId != null && Number(effectivePropertyId) !== propertyId) {
    throw { statusCode: 403, code: 'PROPERTY_MISMATCH', message: `reservation ${reservationId} does not belong to property ${propertyId}` };
  }
}

const ROOM_OVERLAP_SQLSTATE = '23P01';
const ROOM_OVERLAP_RESPONSE = {
  status: 'CONFLICT',
  code: 'ROOM_OVERLAP',
  message: 'Room is already occupied or reserved for the requested dates.'
};

const parseDecimal = (value: any, fallback = 0) => {
  const number = Number(value ?? fallback);
  return Number.isFinite(number) ? number : Number(fallback);
};

const computeBillingSummary = (baseSubtotal: any, discountAmountInput: any, discountPercentInput: any, amountPaidInput: any) => {
  const subtotal = Math.max(parseDecimal(baseSubtotal, 0), 0);
  const discountPercent = Math.max(parseDecimal(discountPercentInput, 0), 0);
  const fixedDiscount = Math.max(parseDecimal(discountAmountInput, 0), 0);
  const computedDiscount = discountPercent > 0 ? subtotal * (discountPercent / 100) : fixedDiscount;
  const discount = Math.min(Math.max(computedDiscount, 0), subtotal);
  const totalAfterDiscount = Math.max(subtotal - discount, 0);
  const amountPaid = Math.max(parseDecimal(amountPaidInput, 0), 0);
  const remainingBalance = Math.max(totalAfterDiscount - amountPaid, 0);
  const paymentStatus = amountPaid <= 0 ? 'UNPAID' : remainingBalance <= 0.01 ? 'PAID' : 'PARTIAL';

  return {
    subtotal,
    discount,
    discountPercent,
    totalAfterDiscount,
    amountPaid,
    remainingBalance,
    paymentStatus
  };
};

// Idempotency middleware
import { computeRequestHash } from './utils/hash';

// Module-level pool reference, set after Pool construction (below).
// The extracted cache body reads this so tests can pass a mock instead.
let __oakGlobalPoolRef: any = null;

/**
 * Named global idempotency cache body (three-arg Express middleware signature).
 * Extracted so the POST /api/bookings global-bypass test can exercise the
 * actual production logic without opening a Pool or server.
 *
 * The returned closure is the real cache logic. Callers that only need to
 * invoke the cache body directly (tests) pass a mock pool via the optional
 * argument. When no argument is given, the module-level `pool` is used.
 */
function globalIdempotencyCacheBody(poolOverride?: any) {
  return async function globalIdempotencyCache(req: any, res: any, next: any): Promise<void> {
    const effectivePool: any = poolOverride ?? __oakGlobalPoolRef ?? pool;
    const key = req.headers['idempotency-key'] || req.headers['Idempotency-Key'] || req.headers['Idempotency-Key'.toLowerCase()];
    if (!key) return next();
    const idKey = String(key);
    try {
      const reqHash = computeRequestHash(req.method, req.path, req.body);
      const row = await effectivePool.query('SELECT request_hash, response_body, status_code, expires_at FROM idempotency_keys WHERE key = $1', [idKey]);
      if (hasRows(row)) {
        const r = row.rows[0];
        // expired
        if (r.expires_at && new Date(r.expires_at) < new Date()) {
          await effectivePool.query('DELETE FROM idempotency_keys WHERE key = $1', [idKey]);
          return next();
        }
        if (r.request_hash !== reqHash) {
          return res.status(409).json({ status: 'FAILED', message: 'Idempotency key conflict: different request payload' });
        }
        if (r.response_body) {
          res.setHeader('X-Idempotency', 'HIT');
          return res.status(r.status_code || 200).send(r.response_body);
        }
        const waitSeconds = Number(process.env.IDEMPOTENCY_WAIT_SECONDS || 10);
        const intervalMs = 500;
        const maxIter = Math.ceil((waitSeconds * 1000) / intervalMs);
        for (let i = 0; i < maxIter; i++) {
          await new Promise((r) => setTimeout(r, intervalMs));
          const check = await effectivePool.query('SELECT response_body, status_code, expires_at FROM idempotency_keys WHERE key = $1', [idKey]);
          if (hasRows(check) && check.rows[0].response_body) {
            const cr = check.rows[0];
            res.setHeader('X-Idempotency', 'HIT');
            return res.status(cr.status_code || 200).send(cr.response_body);
          }
        }
        return res.status(202).json({ status: 'IN_PROGRESS' });
      }

      // Insert a placeholder to mark in-progress
      const expiresAt = new Date(Date.now() + (Number(process.env.IDEMPOTENCY_TTL_MINUTES || 1440) * 60 * 1000));
      try {
        await effectivePool.query('INSERT INTO idempotency_keys (key, request_hash, expires_at) VALUES ($1, $2, $3)', [idKey, reqHash, expiresAt.toISOString()]);
      } catch (insertErr: any) {
        if (insertErr.code === '23505') {
          const waitSeconds = Number(process.env.IDEMPOTENCY_WAIT_SECONDS || 10);
          const intervalMs = 500;
          const maxIter = Math.ceil((waitSeconds * 1000) / intervalMs);
          for (let i = 0; i < maxIter; i++) {
            await new Promise((r) => setTimeout(r, intervalMs));
            const check = await effectivePool.query('SELECT response_body, status_code, expires_at, request_hash FROM idempotency_keys WHERE key = $1', [idKey]);
            if (hasRows(check)) {
              const cr = check.rows[0];
              if (cr.request_hash !== reqHash) {
                return res.status(409).json({ status: 'FAILED', message: 'Idempotency key conflict: different request payload' });
              }
              if (cr.response_body) {
                res.setHeader('X-Idempotency', 'HIT');
                return res.status(cr.status_code || 200).send(cr.response_body);
              }
            }
          }
          return res.status(202).json({ status: 'IN_PROGRESS' });
        }
        throw insertErr;
      }
      (req as any)._idempotency_key = idKey;
      (req as any)._request_hash = reqHash;

      const originalSend = res.send.bind(res);
      res.send = (body: any) => {
        if (idKey) {
          const statusCode = res.statusCode || 200;
          const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
          let headersStr = '{}';
          try {
            headersStr = JSON.stringify(res.getHeaders ? res.getHeaders() : {});
          } catch (_e) {}
          effectivePool.query(
            'UPDATE idempotency_keys SET response_body = $1, response_headers = $2, status_code = $3 WHERE key = $4',
            [bodyStr, headersStr, statusCode, idKey]
          ).catch((err: any) => console.error('Error persisting idempotency key', err));
        }
        return originalSend(body);
      };

      return next();
    } catch (err) {
      console.error('Idempotency middleware error', err);
      return res.status(500).json({ status: 'ERROR', message: 'Idempotency middleware error' });
    }
  };
}

app.use(async (req, res, next) => {
  // Only for mutating methods
  if (!['POST','PUT','PATCH','DELETE'].includes(req.method)) return next();
  // Bypass cache global untuk rute Kalkulator HPP AI & Sync Harga Pasar agar analisis selalu fresh
  if (req.path.startsWith('/api/pos/hpp-calculator')) return next();
  if (req.path.startsWith('/api/doku') || req.path.startsWith('/api/public/room-order') || req.path.startsWith('/api/public/table-order') || req.path.startsWith('/api/webhooks/doku')) return next();
  // Bypass cache global HANYA untuk POST /api/pos/orders:
  // Dedup POS ditangani di domain (unique partial index di pos_orders + replay
  // dari data order tersimpan). Cache global (idempotency_keys) tidak diaktifkan
  // untuk rute ini agar replay tidak melewati pemeriksaan auth/property-scope.
  if (req.method === 'POST' && req.path === '/api/pos/orders') return next();
  // Bypass cache global untuk POST /api/pos/orders/:id/room-charge:
  if (req.method === 'POST' && /^\/api\/pos\/orders\/\d+\/room-charge$/.test(req.path)) return next();
  // Bypass cache global untuk POST /api/pos/orders/:id/pay (settlement CASH):
  // Canonical path harus memiliki segmen <id> murni digit lalu /pay, tanpa
  // trailing slash. Dedup ditangani di domain service
  // (uq_pos_settlements_order + uq_pos_settlements_idempotency +
  // request_fingerprint). Cache global (idempotency_keys) TIDAK dipakai agar
  // replay tidak melewati auth/permission/property-scope.
  if (req.method === 'POST' && /^\/api\/pos\/orders\/\d+\/pay$/.test(req.path)) return next();
  // Bypass cache global untuk PUT /api/pos/orders/:id (POS-EDIT-1A):
  // Dedup ditangani di handler via body.idempotency_key + tabel
  // pos_order_edit_requests. Regex mencakup varian trailing slash & kapitalisasi
  // (case-insensitive + "/?" opsional); <id> divalidasi di handler sebagai digit.
  // Cache global (idempotency_keys) TIDAK dipakai agar HIT tidak pernah
  // melewati auth/permission/property-scope.
  if (req.method === 'PUT' && /^\/api\/pos\/orders\/[^/]+\/?$/i.test(req.path)) return next();
  if (req.method === 'DELETE' && /^\/api\/pos\/orders\/[^/]+\/?$/i.test(req.path)) return next();
  // Non-canonical variants of /api/pos/orders (trailing slash / case difference) → 404.
  // Express default (case-sensitive routing=false, strict routing=false) routes these
  // to the same POS handler; reject here BEFORE global cache lookup so they never
  // create or read idempotency_keys.
  if (req.method === 'POST' && /^\/api\/pos\/orders\/?$/i.test(req.path) && req.path !== '/api/pos/orders') {
    return res.status(404).json({ status: 'ERROR', code: 'NOT_FOUND', message: 'Not Found' });
  }
  // Non-canonical variants of /api/pos/orders/:id/pay (case difference,
  // non-digit id, extra segments, trailing slash) → 404 SEBELUM cache global.
  // Express default (case-sensitive routing=false, strict routing=false)
  // me-routing varian ini ke handler yang sama; kita tolak di sini agar
  // varian tidak pernah menulis/membaca idempotency_keys.
  if (
    req.method === 'POST' &&
    /^\/api\/pos\/orders\/.+\/pay\/?$/i.test(req.path) &&
    !/^\/api\/pos\/orders\/\d+\/pay$/.test(req.path)
  ) {
    return res.status(404).json({ status: 'ERROR', code: 'NOT_FOUND', message: 'Not Found' });
  }
  if (
    req.method === 'POST' &&
    /^\/api\/pos\/orders\/.+\/room-charge\/?$/i.test(req.path) &&
    !/^\/api\/pos\/orders\/\d+\/room-charge$/.test(req.path)
  ) {
    return res.status(404).json({ status: 'ERROR', code: 'NOT_FOUND', message: 'Not Found' });
  }
  // Unit 3C-02: bypass cache global untuk POST /api/bookings (semua varian
  // kapitalisasi + trailing slash, query string tidak termasuk dalam req.path).
  // Dedup booking handled di domain (booking_create_requests + legacy scoped
  // cache setelah auth/property authorization). Cache global TIDAK dipakai
  // agar HIT tidak pernah melewati auth/property-scope.
  if (isBookingCreateRequest(req.method, req.path)) return next();
  // Delegate to the extracted global cache body (non-booking paths only).
  await globalIdempotencyCacheBody()(req, res, next);
});


const pool = new Pool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 5432,
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'secretpassword',
  database: process.env.DB_NAME || 'oak_hotel_db',
  max: Number(process.env.DB_POOL_MAX) || 15,
  connectionTimeoutMillis: Number(process.env.DB_CONNECTION_TIMEOUT_MS) || 10000,
  idleTimeoutMillis: Number(process.env.DB_IDLE_TIMEOUT_MS) || 30000,
  statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS) || 10000,
  keepAlive: true,
});
pool.on('error', (err) => {
  console.error('[DB POOL ERROR] Unexpected idle client error:', err?.message || err);
});
__oakGlobalPoolRef = pool;

// Health check endpoints for Google Cloud Run Liveness/Readiness probes and uptime monitors
app.get(['/api/health', '/healthz'], async (_req, res) => {
  try {
    const start = Date.now();
    // Fast 2-second timeout probe to verify DB responsiveness
    await Promise.race([
      pool.query('SELECT 1 AS alive'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DB health query timeout')), 2000)),
    ]);
    const latencyMs = Date.now() - start;
    return res.status(200).json({
      status: 'OK',
      timestamp: new Date().toISOString(),
      database: 'CONNECTED',
      latencyMs,
    });
  } catch (err: any) {
    console.error('[HEALTH CHECK FAILED]:', err?.message || err);
    return res.status(503).json({
      status: 'UNHEALTHY',
      timestamp: new Date().toISOString(),
      database: 'DISCONNECTED',
      error: err?.message || 'Database connection unavailable',
    });
  }
});

app.use(createOperationalAccessGuard(pool));
app.use(createActivityLogMiddleware(pool));

// Simple SSE clients registry - property-scoped
const sseClients = new Map<number, Array<{ res: import('express').Response; lastActivity: number }>>();
function getOrCreatePropertyClients(propertyId: number) {
  if (!sseClients.has(propertyId)) sseClients.set(propertyId, []);
  return sseClients.get(propertyId)!;
}

/**
 * Fan-out an event to local in-memory SSE clients only.
 * Called either by the PostgreSQL bus after a cross-instance notification,
 * or as a fallback when the bus publish fails.
 */
function broadcastToLocalSseClients(eventType: string, payload: any, propertyId?: number): void {
  if (propertyId == null || !Number.isInteger(propertyId) || propertyId <= 0) {
    return;
  }
  const clients = sseClients.get(propertyId);
  if (!clients || clients.length === 0) {
    return;
  }
  const data = `event: ${eventType}\ndata: ${JSON.stringify({ ...payload, timestamp: new Date().toISOString() })}\n\n`;
  for (const client of clients) {
    try {
      client.res.write(data);
    } catch (e: any) {
      console.error(`[SSE] write error for ${eventType}: ${e?.message || String(e)}`);
    }
  }
}

// PostgreSQL LISTEN/NOTIFY event bus — enables multi-instance realtime
const realtimeBus = createPostgresRealtimeBus({
  pool,
  listenerConfig: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'secretpassword',
    database: process.env.DB_NAME || 'oak_hotel_db',
  },
});

/**
 * Public broadcast entry point used by all mutation routes.
 * Publishes to the PostgreSQL bus asynchronously; falls back to local SSE fan-out on failure.
 * Never blocks the caller — business mutations must not wait for realtime delivery.
 * Never throws — realtime failures are never surfaced to the client.
 */
function broadcastEvent(eventType: string, payload: any, propertyId?: number): void {
  if (propertyId == null || !Number.isInteger(propertyId) || propertyId <= 0) {
    return;
  }
  void realtimeBus.publish(eventType, payload, propertyId)
    .then((published) => {
      if (!published) {
        // Publish validation or pg_notify failed — fall back to local-only fan-out
        broadcastToLocalSseClients(eventType, payload, propertyId);
      }
    })
    .catch(() => {
      // Defensive fallback — should never happen given publish() never throws,
      // but protects callers from an unexpected rejection.
      broadcastToLocalSseClients(eventType, payload, propertyId);
    });
}

app.get('/api/events', requireAuth, async (req, res) => {
  const userId = req.user?.id;
  const userPropertyId = Number(req.user?.property_id);
  const requestedPropertyId = Number(req.query.property_id);

  // Require explicit valid property_id
  if (!Number.isInteger(requestedPropertyId) || requestedPropertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'INVALID_PROPERTY_ID', message: 'property_id query parameter is required and must be a positive integer' });
  }

  // Validate property scope
  const isSuperAdmin = userId ? await isPlatformSuperAdmin(pool, userId) : false;
  if (!isSuperAdmin && requestedPropertyId !== userPropertyId) {
    return res.status(403).json({ status: 'ERROR', code: 'PROPERTY_SCOPE_REQUIRED', message: 'Tidak memiliki akses ke properti ini' });
  }

  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders && res.flushHeaders();
  res.write('retry: 10000\n\n');
  res.write(': connected\n\n'); // initial connection event

  const propertyId = requestedPropertyId;
  const clients = getOrCreatePropertyClients(propertyId);
  const clientEntry = { res, lastActivity: Date.now() };
  clients.push(clientEntry);

  const heartbeatInterval = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
      clientEntry.lastActivity = Date.now();
    } catch {
      clearInterval(heartbeatInterval);
      cleanup();
    }
  }, 15000);

  let _cleaned = false;
  function cleanup() {
    if (_cleaned) return;
    _cleaned = true;
    clearInterval(heartbeatInterval);
    const idx = clients.indexOf(clientEntry);
    if (idx !== -1) clients.splice(idx, 1);
    // Clean up empty property entries
    if (clients.length === 0) {
      sseClients.delete(propertyId);
    }
  }

  res.on('close', cleanup);
  res.on('error', cleanup);
});

async function startServer() {
  const schemaInit = (process.env.RUN_SCHEMA_INITIALIZATION || '').trim().toLowerCase() === 'true';
  if (schemaInit) {
    console.log('Database schema initialization enabled');
    await initializeDatabase(pool);
  } else {
    console.log('Database schema initialization skipped');
    await ensureBookingCreateRequestsSchema(pool);
    await ensureInventoryTahapAR1Schema(pool);
  }
  await ensureDokuSchema(pool);
  await seedSuperAdmin(pool);
  const sweepSummary = await sweepExpiredLocks();
  const reconciliation = await reconcileCanonicalAvailability(pool);
  console.log('Database connected, expired holds swept, and canonical availability reconciled.', {
    sweepSummary,
    reconciliation
  });

  // Start the PostgreSQL LISTEN/NOTIFY bus
  await realtimeBus.start((event) => {
    broadcastToLocalSseClients(event.eventType, event.payload, event.propertyId);
  });

  const port = Number(process.env.PORT) || 5000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Backend running on port ${port}`);
  });

  // Clean shutdown: stop the LISTEN client so PostgreSQL releases the channel
  let shuttingDown = false;
  async function gracefulShutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('SIGTERM/SIGINT received. Stopping realtime bus...');
    await realtimeBus.stop();
    process.exit(0);
  }
  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
}

if (require.main === module) {
  startServer().catch((err: any) => {
    console.error('Backend startup failed:', err.message);
    process.exitCode = 1;
  });
}

export { app, pool, createCanonicalBooking, realtimeBus, globalIdempotencyCacheBody, bookingScopedLegacyCacheLookup, bookingScopedLegacyCachePersist, bookingScopedLegacyCacheClaim, buildScopedBookingPayloadFingerprint };

// Helper generate booking identifier with source-based prefix.
// Example: WALKIN-20260821-0001 or OTA-20260821-0001.
async function generateBookingId(client: any, source: string = 'WALKIN'): Promise<string> {
  const normalizedSource = String(source || 'WALKIN').toUpperCase() === 'OTA' ? 'OTA' : 'WALKIN';
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const prefix = `${normalizedSource}-${dateStr}-`;

  const res = await client.query(
    `SELECT COALESCE(MAX(CAST(SPLIT_PART(booking_number, '-', 3) AS INTEGER)), 0) + 1 AS next_seq
     FROM reservations WHERE booking_number LIKE $1`,
    [`${prefix}%`]
  );

  const nextSeq = Number(res.rows[0]?.next_seq ?? 1);
  return `${prefix}${String(nextSeq).padStart(4, '0')}`;
}

async function generateBookingNumber(client: any): Promise<string> {
  return generateBookingId(client, 'WALKIN');
}

function getPropertyLocalDateSegment(dateValue: Date | string = new Date()): string {
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const year = formatted.find((part) => part.type === 'year')?.value ?? '00';
  const month = formatted.find((part) => part.type === 'month')?.value ?? '01';
  const day = formatted.find((part) => part.type === 'day')?.value ?? '01';
  return `${year}${month}${day}`;
}

async function createBookingRecordForReservation(
  client: any,
  reservationPayload: {
    roomId: number;
    guestName: string;
    guestPhone?: string | null;
    bookingSource: string;
    legacyBookingNumber: string;
    correlationId: string;
    propertyId: number;
    propertyCode: string;
  }
) {
  const propertyCode = String(reservationPayload.propertyCode || 'LWG').trim().toUpperCase();
  const localDateSegment = getPropertyLocalDateSegment(new Date());
  let bid = '';
  let attempt = 0;

  while (attempt < 5) {
    bid = generateBid(propertyCode, localDateSegment);
    const exists = await client.query('SELECT 1 FROM bookings WHERE bid = $1', [bid]);
    if (!hasRows(exists)) {
      break;
    }
    attempt += 1;
  }

  if (!bid) {
    throw new Error('Failed to generate unique booking BID');
  }

  const bookingInsert = await client.query(
    `INSERT INTO bookings (
      bid,
      property_id,
      guest_name_snapshot,
      guest_phone_snapshot,
      booking_source,
      channel,
      booking_status,
      currency_code,
      legacy_booking_number,
      created_by,
      correlation_id,
      created_at,
      updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), NOW())
    RETURNING *;`,
    [
      bid,
      reservationPayload.propertyId,
      String(reservationPayload.guestName || '').trim() || 'Guest',
      reservationPayload.guestPhone || null,
      String(reservationPayload.bookingSource || 'WALKIN').toUpperCase(),
      null,
      'ACTIVE',
      'IDR',
      reservationPayload.legacyBookingNumber,
      'PMS',
      reservationPayload.correlationId || null,
    ]
  );

  return bookingInsert.rows[0];
}

function normalizeRoomPhysicalStatus(value: any): string | null {
  const normalized = String(value || '').trim().toUpperCase();
  if (!normalized) return null;
  if (normalized === 'READY' || normalized === 'VACANT' || normalized === 'VACANT_CLEAN') return 'VACANT_CLEAN';
  if (normalized === 'KOTOR' || normalized === 'DIRTY' || normalized === 'VACANT_DIRTY') return 'VACANT_DIRTY';
  if (normalized === 'OCCUPIED' || normalized === 'BOOKED' || normalized === 'OCCUPIED_CLEAN') return 'OCCUPIED_CLEAN';
  if (normalized === 'OCCUPIED_DIRTY') return 'OCCUPIED_DIRTY';
  if (normalized === 'CLEANING') return 'CLEANING';
  if (normalized === 'INSPECTED') return 'INSPECTED';
  if (normalized === 'MAINT' || normalized === 'MAINTENANCE' || normalized === 'OUT_OF_ORDER') return 'OUT_OF_ORDER';
  if (normalized === 'OUT_OF_SERVICE') return 'OUT_OF_SERVICE';
  return null;
}

function isRoomStatusSellable(statusValue: any): boolean {
  const normalizedStatus = normalizeRoomPhysicalStatus(statusValue);
  if (normalizedStatus === null) {
    return true;
  }
  return normalizedStatus !== 'OUT_OF_ORDER' && normalizedStatus !== 'OUT_OF_SERVICE';
}

function isRoomOverlapViolation(err: any): boolean {
  const code = String(err?.code || '');
  return code === ROOM_OVERLAP_SQLSTATE || code === 'ROOM_OVERLAP';
}

function sendRoomOverlapConflict(res: express.Response) {
  return res.status(409).json(ROOM_OVERLAP_RESPONSE);
}

const RESERVATION_PATCH_CRITICAL_KEYS = new Set([
  'status',
  'stay_status',
  'room_id',
  'check_in',
  'check_out',
  'booking_id',
  'stay_sequence'
]);

const RESERVATION_PATCH_ALLOWLIST = new Set([
  'property_id',
  'guest_name',
  'guest_phone',
  'guest_segment',
  'subtotal_amount',
  'total_price',
  'discount_amount',
  'discount_percent',
  'amount_paid',
  'remaining_balance',
  'payment_status',
  'ktp_path',
  'identity_number',
  'has_valid_identity',
  'bukti_bayar_path',
  'booking_type'
]);

type RoomTypeIdentity = {
  roomTypeId: number | null;
  roomTypeName: string;
};

async function resolveReservationRoomType(client: any, roomId: number): Promise<RoomTypeIdentity> {
  const roomRow = await client.query(
    `SELECT r.room_type_id, COALESCE(rt.name, r.name) AS room_type
     FROM rooms r
     LEFT JOIN room_types rt ON rt.id = r.room_type_id
     WHERE r.id = $1`,
    [roomId]
  );

  if (!hasRows(roomRow) || !roomRow.rows[0].room_type) {
    throw new Error(`room not found for reservation room_id ${roomId}`);
  }

  const rawId = roomRow.rows[0].room_type_id;
  return {
    roomTypeId: rawId === null || rawId === undefined ? null : Number(rawId),
    roomTypeName: String(roomRow.rows[0].room_type)
  };
}

function toRoomTypeIdentity(rawTypeId: any, rawTypeName: any): RoomTypeIdentity {
  return {
    roomTypeId: rawTypeId === null || rawTypeId === undefined ? null : Number(rawTypeId),
    roomTypeName: String(rawTypeName || '')
  };
}

async function lockAndValidateAvailabilityDates(
  client: any,
  roomType: RoomTypeIdentity,
  dates: string[],
  mode: 'EXTEND' | 'SHORTEN'
) : Promise<Map<string, CanonicalAvailabilityRow>> {
  const roomTypeId = requireCanonicalRoomTypeId(roomType, 'reservation inventory change');
  const rows = await lockCanonicalAvailabilityRows(
    client,
    dates.map(date => ({ roomTypeId, roomTypeName: roomType.roomTypeName, date }))
  );
  for (const date of dates) {
    const availability = rows.get(canonicalAvailabilityKey(roomTypeId, date))!;
    const reservedQty = availability.reservedQty;
    const totalRooms = availability.totalRooms;
    if (mode === 'EXTEND') {
      const blockedCount = await getBlockedRoomsCountForTypeAndDate(client, roomTypeId, date);
      const sellableCapacity = totalRooms - blockedCount;
      if (reservedQty >= sellableCapacity) {
        throw new Error(`capacity exhausted for ${roomType.roomTypeName} on ${date}`);
      }
    } else if (reservedQty < 1) {
      throw new Error(`reserved_qty underflow for ${roomType.roomTypeName} on ${date}`);
    }
  }
  return rows;
}

// C2C2: Deterministic multi-row availability locking helper.
// Accepts canonical identities, deduplicates, sorts by (room_type_id ASC, date ASC),
// locks all rows with FOR UPDATE, and returns them keyed by canonical identity string.
type AvailabilityLockKey = CanonicalAvailabilityKey & { roomTypeName: string };

function requireCanonicalRoomTypeId(ident: RoomTypeIdentity, context: string): number {
  if (!Number.isInteger(ident.roomTypeId) || Number(ident.roomTypeId) <= 0) {
    throw new Error(`INVENTORY_INTEGRITY_ERROR: canonical room_type_id is required for ${context}`);
  }
  return Number(ident.roomTypeId);
}

async function lockAvailabilityRows(
  client: any,
  keys: AvailabilityLockKey[]
): Promise<Map<string, CanonicalAvailabilityRow>> {
  return lockCanonicalAvailabilityRows(client, keys);
}

function availabilityMapKey(ident: RoomTypeIdentity, date: string): string {
  return canonicalAvailabilityKey(requireCanonicalRoomTypeId(ident, `availability on ${date}`), date);
}

// Returns a read-only check-in progress snapshot for multi-room bookings.
// Used by GET /reservations/:id so the frontend can show "X/N kamar check-in"
// without any persisted booking-level status change.
function buildCheckinProgressSummary(children: any[]): {
  totalChildren: number;
  checkedInCount: number;
  bookedCount: number;
  checkedOutCount: number;
  cancelledCount: number;
  pendingCount: number;
} | null {
  if (!children || children.length < 2) return null;
  let checkedIn = 0;
  let booked = 0;
  let checkedOut = 0;
  let cancelled = 0;
  for (const child of children) {
    const s = String(child.status || '').toUpperCase();
    if (s === 'CHECKED_IN') checkedIn++;
    else if (s === 'BOOKED') booked++;
    else if (s === 'CHECKED_OUT') checkedOut++;
    else if (s === 'CANCELLED') cancelled++;
  }
  return {
    totalChildren: children.length,
    checkedInCount: checkedIn,
    bookedCount: booked,
    checkedOutCount: checkedOut,
    cancelledCount: cancelled,
    pendingCount: children.length - checkedIn - checkedOut - cancelled
  };
}


// RM-1B drift fix: checkout must release reserved_qty for each occupied night.
// Reconciliation semantics treat CHECKED_OUT stays as non-consuming; releasing here
// keeps runtime ledger consistent with canonical startup reconciliation.
async function releaseReservationStayInventory(
  client: any,
  ident: RoomTypeIdentity,
  checkIn: string | Date,
  checkOut: string | Date
) {
  const dates = enumerateHotelDates(hotelDateKey(checkIn), hotelDateKey(checkOut));
  if (dates.length === 0) {
    return;
  }

  const roomTypeId = requireCanonicalRoomTypeId(ident, 'checkout inventory release');
  const rows = await lockCanonicalAvailabilityRows(
    client,
    dates.map(date => ({ roomTypeId, roomTypeName: ident.roomTypeName, date }))
  );
  for (const date of dates) {
    const row = rows.get(canonicalAvailabilityKey(roomTypeId, date))!;
    if (row.reservedQty < 1) {
      throw new Error(`INVENTORY_INTEGRITY_ERROR: reserved_qty underflow for ${ident.roomTypeName} on ${date} (reserved_qty=${row.reservedQty}, release=1)`);
    }
  }
  for (const date of dates) {
    await mutateCanonicalAvailabilityRow(client, rows.get(canonicalAvailabilityKey(roomTypeId, date))!, -1);
  }
}

async function findActiveRoomOverlap(
  client: any,
  targetRoomId: number,
  requestedCheckIn: string | Date,
  requestedCheckOut: string | Date,
  excludeReservationId: number | null = null,
  options?: {
    stayType?: string;
    startAt?: string | Date | null;
    endAt?: string | Date | null;
    bufferMinutes?: number;
    propertyTimezone: string;
  }
) {
  const stayType = options?.stayType || 'OVERNIGHT';
  if (stayType === 'DAY_USE' && options?.startAt && options?.endAt) {
    const startTs = typeof options.startAt === 'string' ? options.startAt : options.startAt.toISOString();
    const endTs = typeof options.endAt === 'string' ? options.endAt : options.endAt.toISOString();
    const bufferMins = options.bufferMinutes || 60;
    return client.query(
      `SELECT existing.id, existing.booking_number, existing.check_in, existing.check_out, existing.status
       FROM reservations existing
       WHERE existing.room_id = $1
         AND existing.status IN ('BOOKED','CHECKED_IN')
         AND ($4::int IS NULL OR existing.id <> $4)
         AND (
           -- 1. Collision with another DAY_USE on same room with buffer
           (existing.stay_type = 'DAY_USE' AND existing.start_at < ($3::timestamptz + ($5 || ' minutes')::interval) AND (existing.end_at + ($5 || ' minutes')::interval) > $2::timestamptz)
           OR
           -- 2. Collision with OVERNIGHT stay on same room
           (existing.stay_type = 'OVERNIGHT' AND
            ((existing.check_in::date + TIME '14:00:00') AT TIME ZONE $6)
              < ($3::timestamptz + ($5 || ' minutes')::interval)
            AND (((existing.check_out::date + TIME '12:00:00') AT TIME ZONE $6)
              + ($5 || ' minutes')::interval) > $2::timestamptz)
         )
       LIMIT 1
       FOR UPDATE OF existing`,
      [targetRoomId, startTs, endTs, excludeReservationId, bufferMins, options.propertyTimezone]
    );
  }

  return client.query(
    `SELECT existing.id, existing.booking_number, existing.check_in, existing.check_out, existing.status
     FROM reservations existing
     WHERE existing.room_id = $1
       AND existing.status IN ('BOOKED','CHECKED_IN')
       AND ($4::int IS NULL OR existing.id <> $4)
       AND (
         (existing.stay_type = 'OVERNIGHT' AND existing.check_in < $2::date AND existing.check_out > $3::date)
         OR
         (existing.stay_type = 'DAY_USE' AND existing.start_at::date >= $3::date AND existing.start_at::date < $2::date)
       )
     LIMIT 1
     FOR UPDATE OF existing`,
    [targetRoomId, requestedCheckOut, requestedCheckIn, excludeReservationId]
  );
}

async function findActiveOperationalBlockOverlap(
  client: any,
  targetRoomId: number,
  requestedCheckIn: string | Date,
  requestedCheckOut: string | Date,
  excludeBlockId: number | null = null
) {
  return client.query(
    `SELECT id, block_type, start_date, end_date
     FROM room_operational_blocks
     WHERE room_id = $1
       AND status IN ('ACTIVE', 'RELEASED')
       AND start_date < $2::date
       AND end_date > $3::date
       AND ($4::int IS NULL OR id <> $4)
     LIMIT 1
     FOR UPDATE`,
    [targetRoomId, requestedCheckOut, requestedCheckIn, excludeBlockId]
  );
}

async function getBlockedRoomsCountForTypeAndDate(
  client: any,
  roomTypeId: number,
  date: string
): Promise<number> {
  const res = await client.query(
    `SELECT COUNT(*)::int AS blocked_count
     FROM room_operational_blocks
     WHERE room_type_id = $1
       AND status IN ('ACTIVE', 'RELEASED')
       AND start_date <= $2::date
       AND end_date > $2::date`,
    [roomTypeId, date]
  );
  return Number(res.rows[0]?.blocked_count || 0);
}

const VALID_EXTENDED_BOOKING_SOURCES = [
  'WALKIN',
  'WALK_IN',
  'DIRECT',
  'WEBSITE',
  'BOOKING_COM',
  'AGODA',
  'TRAVELOKA',
  'TIKET_COM',
  'OTA',
  'OTHER'
];

function normalizeBookingSourceValue(value: any): string {
  if (!value) return 'WALKIN';
  const upper = String(value).trim().toUpperCase();
  if (upper === 'WALK_IN') return 'WALKIN';
  if (VALID_EXTENDED_BOOKING_SOURCES.includes(upper)) {
    return upper;
  }
  return upper.includes('OTA') ? 'OTA' : 'WALKIN';
}

interface BookingCollectionDerivation {
  bookingSource: string;
  bookingChannel: string;
  otaSourceId: number | null;
  channelType: 'WALK_IN' | 'OTA';
  paymentResponsibility: 'HOTEL_COLLECT' | 'OTA_COLLECT';
}

function deriveBookingCollectionContext(
  bookingSource: string,
  bookingChannelRaw: any,
  otaSourceIdRaw: any,
  rawPaymentResponsibility: any
): BookingCollectionDerivation {
  const bookingChannel = bookingChannelRaw ||
    (['TIKET_COM', 'BOOKING_COM', 'AGODA', 'TRAVELOKA'].includes(bookingSource.toUpperCase()) ? 'OTA' : 'WALK_IN');
  const otaSourceId = otaSourceIdRaw ? Number(otaSourceIdRaw) : null;
  const channelType: 'WALK_IN' | 'OTA' =
    (bookingChannel === 'OTA' || ['TIKET_COM', 'BOOKING_COM', 'AGODA', 'TRAVELOKA'].includes(bookingSource.toUpperCase()) || otaSourceId) ? 'OTA' : 'WALK_IN';
  let paymentResponsibility: 'HOTEL_COLLECT' | 'OTA_COLLECT' = 'HOTEL_COLLECT';
  if (rawPaymentResponsibility === 'OTA_COLLECT' || rawPaymentResponsibility === 'HOTEL_COLLECT') {
    if (rawPaymentResponsibility === 'OTA_COLLECT' && channelType !== 'OTA') {
      throw createHttpError(400, 'payment_responsibility=OTA_COLLECT is only valid for OTA bookings; non-OTA must be HOTEL_COLLECT');
    }
    paymentResponsibility = rawPaymentResponsibility;
  } else if (rawPaymentResponsibility !== undefined && rawPaymentResponsibility !== null && rawPaymentResponsibility !== '') {
    throw createHttpError(400, 'payment_responsibility must be either HOTEL_COLLECT or OTA_COLLECT');
  }
  if (channelType !== 'OTA' && paymentResponsibility === 'OTA_COLLECT') {
    paymentResponsibility = 'HOTEL_COLLECT';
  }
  return { bookingSource, bookingChannel, otaSourceId, channelType, paymentResponsibility };
}

function normalizeGuestSegmentValue(value: any): string {
  const normalized = String(value || 'Reguler');
  return ['Reguler', 'Group', 'Corporate'].includes(normalized) ? normalized : 'Reguler';
}

function normalizeCurrencyCodeValue(value: any): string {
  return String(value || 'IDR').trim().toUpperCase() || 'IDR';
}

function toPositiveInteger(value: any, fallback = 1): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function createHttpError(statusCode: number, message: string, code?: string) {
  const error: any = new Error(message);
  error.statusCode = statusCode;
  if (code) {
    error.code = code;
  }
  return error;
}

function isUniqueViolation(err: any): boolean {
  return String(err?.code || '') === '23505';
}

function responseStatusTextForCode(statusCode: number): 'SUCCESS' | 'FAILED' | 'ERROR' {
  if (statusCode >= 500 || statusCode === 400) {
    return 'ERROR';
  }
  return 'FAILED';
}

async function persistIdempotencyResult(req: any, res: express.Response, statusCode: number, responseObj: any) {
  const idKey = (req as any)._idempotency_key;
  if (!idKey) {
    return;
  }

  const respBody = JSON.stringify(responseObj);
  let headersObj: any = {};
  try {
    headersObj = (res as any).getHeaders ? (res as any).getHeaders() : { 'content-type': 'application/json' };
  } catch (_e) {
    headersObj = { 'content-type': 'application/json' };
  }
  const respHeaders = JSON.stringify(headersObj);
  await pool.query(
    'UPDATE idempotency_keys SET response_body = $1, response_headers = $2, status_code = $3 WHERE key = $4',
    [respBody, respHeaders, statusCode, idKey]
  );
}

// ── Unit 3C-02 Part A: scoped legacy booking cache helpers ────────────────────

/** Parsed business input + upload descriptor; computed once, before any writer. */
function buildScopedBookingPayloadFingerprint(payload: Record<string, any>, fileBuffer: Buffer | null, mimeType?: string): string {
  const omitted = new Set(['request_key', 'correlation_id', '_oak_correlation']);
  const businessPayload = Object.fromEntries(Object.entries(payload).filter(([key]) => !omitted.has(key)));
  const upload = fileBuffer === null ? null : buildEvidenceDescriptor({ bytes: fileBuffer, mime: mimeType });
  const evidenceDescriptor = upload === null ? null : {
    sha256: upload.sha256, byteLength: upload.byteLength, mime: upload.mime
  };
  return computeBookingCreateFingerprint({ businessPayload, evidenceDescriptor });
}

/** Auth/property checks and fingerprint construction belong to the route. */
async function bookingScopedLegacyCacheLookup(
  poolInstance: any, scopedKey: string, fingerprint: string, rawHeaderKey: string
): Promise<{ status: string; statusCode?: number; body?: any }> {
  const scopedRow = await poolInstance.query(
    'SELECT request_hash, response_body, status_code, expires_at FROM idempotency_keys WHERE key = $1', [scopedKey]
  );
  if (hasRows(scopedRow)) {
    const row = scopedRow.rows[0];
    if (row.expires_at && new Date(row.expires_at) < new Date()) {
      // Delete only the still-expired row, never a newly acquired replacement.
      const deleted = await poolInstance.query(
        'DELETE FROM idempotency_keys WHERE key = $1 AND expires_at < NOW() RETURNING key', [scopedKey]
      );
      if (!hasRows(deleted)) return { status: 'in_progress' };
    } else {
      if (row.request_hash !== fingerprint) return { status: 'conflict' };
      if (row.response_body) return { status: 'hit', statusCode: row.status_code || 200, body: JSON.parse(row.response_body) };
      return { status: 'in_progress' };
    }
  }
  const legacyRow = await poolInstance.query(
    'SELECT expires_at FROM idempotency_keys WHERE key = $1', [rawHeaderKey]
  );
  if (hasRows(legacyRow)) {
    const row = legacyRow.rows[0];
    if (!row.expires_at || !(new Date(row.expires_at) < new Date())) return { status: 'unscoped_legacy' };
  }
  return { status: 'none' };
}

/** INSERT success is the only proof of ownership. No row means fail closed. */
async function bookingScopedLegacyCacheClaim(
  poolInstance: any, scopedKey: string, fingerprint: string
): Promise<{ claimed: boolean; row?: any; ownerToken?: string }> {
  const ownerToken = JSON.stringify({ booking_legacy_claim: crypto.randomUUID() });
  const expiresAt = new Date(Date.now() + Number(process.env.IDEMPOTENCY_TTL_MINUTES || 1440) * 60000);
  const inserted = await poolInstance.query(
    'INSERT INTO idempotency_keys (key, request_hash, response_headers, expires_at) VALUES ($1, $2, $3, $4) ' +
    'ON CONFLICT (key) DO NOTHING RETURNING key',
    [scopedKey, fingerprint, ownerToken, expiresAt.toISOString()]
  );
  if (hasRows(inserted)) return { claimed: true, ownerToken };
  const existing = await poolInstance.query(
    'SELECT request_hash, response_body, status_code, expires_at FROM idempotency_keys WHERE key = $1', [scopedKey]
  );
  if (hasRows(existing)) return { claimed: false, row: existing.rows[0] };
  throw Object.assign(new Error('Booking cache claim could not be confirmed'), { statusCode: 503 });
}

/** Finalize only our PENDING placeholder. Never insert or overwrite a FINAL. */
async function bookingScopedLegacyCachePersist(
  poolInstance: any, scopedKey: string, fingerprint: string, ownerToken: string,
  statusCode: number, responseObj: any
): Promise<void> {
  const updated = await poolInstance.query(
    'UPDATE idempotency_keys SET response_body = $1, response_headers = $2, status_code = $3 ' +
    'WHERE key = $4 AND request_hash = $5 AND response_headers = $6 AND response_body IS NULL RETURNING key',
    [JSON.stringify(responseObj), '{}', statusCode, scopedKey, fingerprint, ownerToken]
  );
  if (!hasRows(updated)) throw Object.assign(new Error('Booking cache finalization ownership lost'), { statusCode: 503 });
}


async function createBookingParentRecord(
  client: any,
  bookingPayload: {
    propertyId: number;
    propertyCode: string;
    guestName: string;
    guestPhone: string | null;
    bookerName?: string | null;
    bookerPhone?: string | null;
    bookingChannel?: string | null;
    bookingSource: string;
    otaSourceId?: number | null;
    referral?: string | null;
    channel: string | null;
    currencyCode: string;
    correlationId: string | null;
    createdBy?: string | null;
    globalDiscountType?: string | null;
    globalDiscountValue?: number;
    globalDiscountAmount?: number;
    globalDiscountReason?: string | null;
    globalDiscountGrossBefore?: number;
    globalDiscountNetAfter?: number;
    paymentResponsibility?: string | null;
  }
) {
  const propertyCode = String(bookingPayload.propertyCode || 'LWG').trim().toUpperCase();
  const localDateSegment = getPropertyLocalDateSegment(new Date());
  const guestName = String(bookingPayload.guestName || '').trim() || 'Guest';
  const bookingSource = normalizeBookingSourceValue(bookingPayload.bookingSource);
  let attempt = 0;

  while (attempt < 5) {
    const bid = generateBid(propertyCode, localDateSegment);
    try {
      const bookingInsert = await client.query(
        `INSERT INTO bookings (
          bid,
          property_id,
          guest_name_snapshot,
          guest_phone_snapshot,
          booker_name,
          booker_phone,
          booking_channel,
          booking_source,
          ota_source_id,
          referral,
          channel,
          booking_status,
          currency_code,
          legacy_booking_number,
          created_by,
          correlation_id,
          global_discount_type,
          global_discount_value,
          global_discount_amount,
          global_discount_reason,
          global_discount_gross_before,
          global_discount_net_after,
          payment_responsibility,
          created_at,
          updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, NOW(), NOW())
        RETURNING *;`,
        [
          bid,
          bookingPayload.propertyId,
          guestName,
          bookingPayload.guestPhone || null,
          bookingPayload.bookerName || guestName,
          bookingPayload.bookerPhone || bookingPayload.guestPhone || null,
          bookingPayload.bookingChannel || (['TIKET_COM', 'BOOKING_COM', 'AGODA', 'TRAVELOKA'].includes(bookingSource.toUpperCase()) ? 'OTA' : 'WALK_IN'),
          bookingSource,
          bookingPayload.otaSourceId || null,
          bookingPayload.referral || null,
          bookingPayload.channel || null,
          'ACTIVE',
          bookingPayload.currencyCode || 'IDR',
          null,
          bookingPayload.createdBy || 'PMS',
          bookingPayload.correlationId || null,
          bookingPayload.globalDiscountType || null,
          Number(bookingPayload.globalDiscountValue || 0),
          Number(bookingPayload.globalDiscountAmount || 0),
          bookingPayload.globalDiscountReason || null,
          Number(bookingPayload.globalDiscountGrossBefore || 0),
          Number(bookingPayload.globalDiscountNetAfter || 0),
          bookingPayload.paymentResponsibility || null
        ]
      );

      return bookingInsert.rows[0];
    } catch (err: any) {
      if (isUniqueViolation(err)) {
        attempt += 1;
        continue;
      }
      throw err;
    }
  }

  throw new Error('Failed to generate unique booking BID');
}

async function createChildReservationRecord(
  client: any,
  params: {
    bookingId: number;
    bid: string;
    bookingSource: string;
    child: any;
    staySequence: number;
    correlationId: string | null;
    bookingLegacyNumber?: string | null;
  }
) {
  const child = params.child;
  const discountBase = Number(child.discountBase ?? child.roomGross ?? child.subtotalAmount ?? child.totalPrice ?? 0);
  const billingSummary = computeBillingSummary(discountBase, child.discountAmount, 0, child.amountPaid);
  billingSummary.discountPercent = Number(child.discountPercent || 0);
  const reservationBookingType = normalizeBookingSourceValue(child.bookingType || params.bookingSource);
  const reservationPaymentStatus = child.paymentStatus || billingSummary.paymentStatus;
  let attempt = 0;

  while (attempt < 5) {
    const bookingNumber = await generateBookingId(client, params.bookingSource);

    try {
      const inserted = await client.query(
        `INSERT INTO reservations (
          room_id, guest_name, guest_phone, guest_segment, check_in, check_out,
          total_price, payment_status, discount_amount, discount_percent, amount_paid, remaining_balance,
          booking_number, booking_type, booking_id, stay_sequence, status, stay_status, correlation_id, ktp_path, bukti_bayar_path,
          booker_name, booker_phone, ota_source_id, referral,
          booked_room_type_id_snapshot, booked_room_type_code_snapshot, booked_room_type_name_snapshot,
          booked_room_category_id_snapshot, booked_room_category_code_snapshot, booked_room_category_name_snapshot,
          classification_snapshot_source, classification_snapshotted_at,
          stay_type, start_at, end_at,
          rate_plan_id, subtotal_amount, tax_amount, service_amount,
          is_manual_override, manual_override_reason, discount_reason, special_requests
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
          'BOOKED', 'RESERVED', $17, $18, $19,
          $20, $21, $22, $23,
          $24, $25, $26, $27, $28, $29, $30, CURRENT_TIMESTAMP,
          $31, $32, $33,
          $34, $35, $36, $37,
          $38, $39, $40, $41
        )
        RETURNING *;`,
        [
          child.roomId,
          child.guestName,
          child.guestPhone,
          child.guestSegment,
          child.checkIn,
          child.checkOut,
          billingSummary.totalAfterDiscount,
          reservationPaymentStatus,
          billingSummary.discount,
          billingSummary.discountPercent,
          billingSummary.amountPaid,
          billingSummary.remainingBalance,
          bookingNumber,
          reservationBookingType,
          params.bookingId,
          params.staySequence,
          params.correlationId || null,
          child.ktpPath || null,
          child.buktiBayarPath || null,
          child.bookerName || null,
          child.bookerPhone || null,
          child.otaSourceId || null,
          child.referral || null,
          child.roomTypeIdSnapshot,
          child.roomTypeCodeSnapshot,
          child.roomTypeNameSnapshot,
          child.roomCategoryIdSnapshot,
          child.roomCategoryCodeSnapshot,
          child.roomCategoryNameSnapshot,
          child.classificationSnapshotSource,
          child.stayType || 'OVERNIGHT',
          child.startAt || null,
          child.endAt || null,
          child.ratePlanId || null,
          child.roomGross ?? child.subtotalAmount ?? billingSummary.subtotal,
          child.taxAmount || 0,
          child.serviceAmount || 0,
          Boolean(child.isManualOverride),
          child.manualOverrideReason || null,
          child.discountReason || null,
          child.specialRequests || null
        ]
      );

      return { reservation: inserted.rows[0], bookingNumber };
    } catch (err: any) {
      if (isUniqueViolation(err) && String(err?.constraint || '').includes('reservations_booking_number')) {
        attempt += 1;
        continue;
      }
      throw err;
    }
  }

  throw new Error('Failed to generate unique reservation booking number');
}

type CanonicalBookingResult = {
  booking: {
    id: number;
    bid: string;
    property_id: number;
    guest_name_snapshot: string;
    guest_phone_snapshot: string | null;
    booker_name: string;
    booker_phone: string | null;
    booking_channel: string;
    booking_source: string;
    ota_source_id: number | null;
    referral: string | null;
    channel: string | null;
    currency_code: string;
    booking_status: string;
    legacy_booking_number: string | null;
    guest_id: number | null;
    created_guest_ids: number[];
    correlation_id: string;
    payment_id?: number;
  };
  reservations: any[];
  created_guest_ids: number[];
  correlationId: string;
  bookingLegacyNumber: string | null;
  dp_metadata?: Record<string, unknown>;
};

type ExplicitBookingOutcome =
  | { kind: 'fresh'; result: CanonicalBookingResult; response: import('./domains/reservations/bookingCreateHttpService').BookingCreateHttpResponse }
  | { kind: 'replay'; response: import('./domains/reservations/bookingCreateEndpointService').BookingCreateStoredHttpResponse; bookingId: number };

// Overload: explicit mode returns a discriminated union
async function createCanonicalBooking(
  req: any,
  bookingPayload: Record<string, any>,
  reservationPayloads: any[],
  options: { requirePropertyId?: boolean; explicitContext: ExplicitBookingCreateContext }
): Promise<ExplicitBookingOutcome>;
// Overload: legacy/default mode returns the canonical shape
async function createCanonicalBooking(
  req: any,
  bookingPayload: Record<string, any>,
  reservationPayloads: any[],
  options?: { requirePropertyId?: boolean }
): Promise<CanonicalBookingResult>;
// Implementation
async function createCanonicalBooking(
  req: any,
  bookingPayload: Record<string, any>,
  reservationPayloads: any[],
  options: { requirePropertyId?: boolean; explicitContext?: ExplicitBookingCreateContext } = {}
): Promise<ExplicitBookingOutcome | CanonicalBookingResult> {
  const newlyCreatedGuestIds: number[] = [];
  const rawReservationPayloads = Array.isArray(reservationPayloads) ? reservationPayloads : [];
  if (rawReservationPayloads.length < 1) {
    throw createHttpError(400, 'reservations must be a non-empty array');
  }

  const bookingPropertyId = Number(bookingPayload.property_id);
  if (!Number.isFinite(bookingPropertyId) || bookingPropertyId <= 0) {
    if (options.requirePropertyId === false) {
      throw createHttpError(400, 'property_id is required');
    }
    throw createHttpError(400, 'property_id is required');
  }

  const guestName = String(bookingPayload.guest_name || rawReservationPayloads[0]?.guest_name || '').trim();
  const guestPhone = Object.prototype.hasOwnProperty.call(bookingPayload, 'guest_phone')
    ? String(bookingPayload.guest_phone || '').trim() || null
    : (rawReservationPayloads[0]?.guest_phone ? String(rawReservationPayloads[0]?.guest_phone).trim() : null);
  const guestSegment = normalizeGuestSegmentValue(bookingPayload.guest_segment || rawReservationPayloads[0]?.guest_segment);
  const bookingSource = normalizeBookingSourceValue(bookingPayload.booking_source);
  const bookerName = bookingPayload.booker_name ? String(bookingPayload.booker_name).trim() : guestName;
  const bookerPhone = bookingPayload.booker_phone ? String(bookingPayload.booker_phone).trim() : guestPhone;
  const referral = bookingPayload.referral ? String(bookingPayload.referral).trim() : null;
  const channel = Object.prototype.hasOwnProperty.call(bookingPayload, 'channel')
    ? String(bookingPayload.channel || '').trim() || null
    : null;
  const currencyCode = normalizeCurrencyCodeValue(bookingPayload.currency_code);
  const correlationId = String((req.headers && req.headers['x-correlation-id']) || req.headers?.['X-Correlation-Id'] || `CORR-${Date.now()}`);

  const collectionDerivation = deriveBookingCollectionContext(
    bookingSource,
    bookingPayload.booking_channel,
    bookingPayload.ota_source_id,
    bookingPayload.payment_responsibility
  );
  const bookingChannel = collectionDerivation.bookingChannel;
  const otaSourceId = collectionDerivation.otaSourceId;
  const channelType = collectionDerivation.channelType;
  let paymentResponsibility: 'HOTEL_COLLECT' | 'OTA_COLLECT' = collectionDerivation.paymentResponsibility;

  let rulesMap: Record<string, string> = {};
  try {
    const rulesData = await getQuickBookingRules(pool, bookingPropertyId);
    rulesMap = rulesData.rules[channelType] || {};
  } catch (_err) {
    rulesMap = channelType === 'OTA'
      ? { booker_name: 'REQUIRED', guest_name: 'REQUIRED', rate_plan: 'REQUIRED' }
      : { booker_name: 'REQUIRED', booker_phone: 'REQUIRED', guest_name: 'REQUIRED', guest_phone: 'REQUIRED', identity: 'REQUIRED', payment_method: 'REQUIRED', payment_evidence: 'REQUIRED', rate_plan: 'REQUIRED' };
  }

  // Dynamic validation against configured rules for this property and channel
  const missingFields: string[] = [];

  if (rulesMap['guest_name'] === 'REQUIRED' && !guestName && !rawReservationPayloads.some((r: any) => r.guest_name)) {
    missingFields.push('guest_name');
  }
  if (rulesMap['guest_phone'] === 'REQUIRED' && !guestPhone && !rawReservationPayloads.some((r: any) => r.guest_phone)) {
    missingFields.push('guest_phone');
  }
  if (rulesMap['booker_name'] === 'REQUIRED' && !bookerName) {
    missingFields.push('booker_name');
  }
  if (rulesMap['booker_phone'] === 'REQUIRED' && !bookerPhone) {
    missingFields.push('booker_phone');
  }
  if (rulesMap['guest_segment'] === 'REQUIRED' && !guestSegment) {
    missingFields.push('guest_segment');
  }
  if (rulesMap['referral'] === 'REQUIRED' && !referral) {
    missingFields.push('referral');
  }
  if (rulesMap['identity'] === 'REQUIRED') {
    const hasIdentity = Boolean(
      bookingPayload.ktp_path ||
      bookingPayload.identity_number ||
      bookingPayload.has_valid_identity ||
      rawReservationPayloads.some((r: any) => r.ktp_path || r.identity_number || r.has_valid_identity)
    );
    if (!hasIdentity && !bookingPayload.guest_id) {
      missingFields.push('identity');
    }
  }

  // ── Normalize and validate payment_responsibility BEFORE payment gates ──
  // paymentResponsibility is already derived by collectionDerivation above.

  // ── Unit 3B: explicit payment mode = payment_mode present ──────────────────
  // Legacy requests (no payment_mode) keep their existing payment pipeline below;
  // the strict normalizer is never invoked for them.
  const rawPaymentMode = bookingPayload.payment_mode;
  const hasExplicitPaymentMode = rawPaymentMode !== undefined && rawPaymentMode !== null && rawPaymentMode !== '';
  const paymentIntent: BookingPaymentIntent = hasExplicitPaymentMode
    ? normalizeBookingPaymentIntent(bookingPayload)
    : {
        mode: 'LEGACY',
        ordinaryAmount: 0,
        advanceAmount: 0,
        paymentMethod: null,
        evidencePath: null,
        legacy: true
      };
  const bookingPaymentExplicit = hasExplicitPaymentMode;
  const explicitNonOrdinaryPayment = bookingPaymentExplicit && paymentIntent.mode !== 'PAY_BILL';
  const idempotencyHeaderKey = req?.headers
    ? (req.headers['idempotency-key'] ?? req.headers['Idempotency-Key'] ?? null)
    : null;
  let bookingRequestKey: string | null = null;
  if (bookingPaymentExplicit) {
    bookingRequestKey = resolveBookingRequestKey({
      headerKey: idempotencyHeaderKey,
      bodyKey: bookingPayload.request_key,
      intent: paymentIntent
    }).requestKey;
  }
  // Only a server-prepared context matching this actual canonical input may claim.
  if (options.explicitContext) {
    const ctx = options.explicitContext;
    if (!bookingPaymentExplicit || ctx.propertyId !== bookingPropertyId ||
        ctx.childCount !== rawReservationPayloads.length || ctx.requestKey !== bookingRequestKey ||
        ctx.fingerprintVersion !== BOOKING_CREATE_ENDPOINT_FP_VERSION ||
        typeof ctx.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(ctx.fingerprint) ||
        computeBookingCreateFingerprint({ intent: ctx.intent }) !== computeBookingCreateFingerprint({ intent: paymentIntent })) {
      throw createHttpError(409, 'Explicit context does not match canonical booking input', 'BOOKING_CREATE_CONTEXT_MISMATCH');
    }
  }
  const rawChildOrdinaryTotal = rawReservationPayloads.reduce((sum: number, r: any) => {
    const raw = r && typeof r === 'object' ? r.amount_paid : undefined;
    const value = Number(raw);
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);

  if (bookingPaymentExplicit) {
    // Explicit gates: cash-now per mode (PAY_BILL ordinary, DP advance, UNPAID 0).
    const gateResult = evaluateBookingPaymentGates({
      intent: paymentIntent,
      rules: rulesMap,
      channelType,
      paymentResponsibility,
      paymentMethod: paymentIntent.paymentMethod,
      evidencePath: paymentIntent.evidencePath,
      childOrdinaryTotal: rawChildOrdinaryTotal,
      filePresent: Boolean(req.file)
    });
    if (gateResult.hardReject) {
      throw createHttpError(
        gateResult.hardReject.status,
        gateResult.hardReject.message,
        gateResult.hardReject.code
      );
    }
    for (const missingField of gateResult.missing) {
      if (!missingFields.includes(missingField)) {
        missingFields.push(missingField);
      }
    }
  } else {
    if (rulesMap['payment_method'] === 'REQUIRED') {
      // OTA_COLLECT bypasses payment_method requirement
      if (paymentResponsibility !== 'OTA_COLLECT') {
        const paymentMethod = bookingPayload.payment_method || bookingPayload.initial_payment?.payment_method || rawReservationPayloads[0]?.payment_method;
        if (!paymentMethod) {
          missingFields.push('payment_method');
        }
      }
    }
    if (rulesMap['payment_amount'] === 'REQUIRED') {
      // OTA_COLLECT bypasses payment_amount requirement
      if (paymentResponsibility !== 'OTA_COLLECT') {
        const totalAmountPaid = hasBookingLevelPaymentInput(bookingPayload)
          ? Number(bookingPayload.amount_paid ?? bookingPayload.initial_payment?.amount ?? 0)
          : (rawReservationPayloads.reduce((sum: number, r: any) => sum + Number(r.amount_paid || 0), 0) || Number(bookingPayload.amount_paid || bookingPayload.initial_payment?.amount || 0));
        if (totalAmountPaid <= 0) {
          missingFields.push('payment_amount');
        }
      }
    }
    if (rulesMap['payment_evidence'] === 'REQUIRED') {
      // OTA_COLLECT bypasses payment_evidence requirement
      if (paymentResponsibility !== 'OTA_COLLECT') {
        const totalAmountPaid = hasBookingLevelPaymentInput(bookingPayload)
          ? Number(bookingPayload.amount_paid ?? bookingPayload.initial_payment?.amount ?? 0)
          : (rawReservationPayloads.reduce((sum: number, r: any) => sum + Number(r.amount_paid || 0), 0) || Number(bookingPayload.amount_paid || bookingPayload.initial_payment?.amount || 0));
        const paymentEvidence = bookingPayload.bukti_bayar_path
          || bookingPayload.initial_payment?.payment_evidence_path
          || rawReservationPayloads[0]?.bukti_bayar_path
          || (req.file ? true : null);
        if (totalAmountPaid > 0 && !paymentEvidence) {
          missingFields.push('payment_evidence');
        }
      }
    }
  }
  if (rulesMap['rate_plan'] === 'REQUIRED') {
    const missingRatePlan = rawReservationPayloads.some((r: any) => !r.rate_plan_id && !bookingPayload.rate_plan_id);
    if (missingRatePlan) {
      missingFields.push('rate_plan');
    }
  }

  // If missing fields exist according to configured rules
  if (missingFields.length > 0) {
    const err: any = new Error(`Data pemesanan belum lengkap untuk channel ${channelType}: ${missingFields.join(', ')}`);
    err.statusCode = 400;
    err.code = 'BOOKING_REQUIRED_FIELDS_MISSING';
    err.channel = channelType;
    err.missing = missingFields;
    err.missing_fields = missingFields;
    throw err;
  } else if (!guestName) {
    throw createHttpError(400, 'guest_name is required');
  }

  // ── Unit 3B: explicit DP prerequisites + ordinary plan BEFORE any writer ──
  let dpReceiptEvidence: ReturnType<typeof convertFileToEvidence> = null;
  if (bookingPaymentExplicit && paymentIntent.mode === 'ADVANCE_PAYMENT') {
    // Core 2A receipt method contract: reject unsupported method before writer.
    validateDpReceiptMethod(paymentIntent.paymentMethod);
    const hasEvidencePath = paymentIntent.evidencePath != null
      && String(paymentIntent.evidencePath).trim().length > 0;
    // OTA_COLLECT file is the OTA voucher, never DP evidence.
    const dpEvidenceFile = paymentResponsibility === 'HOTEL_COLLECT' ? (req.file ?? null) : null;
    if (hasEvidencePath && dpEvidenceFile) {
      throw createHttpError(
        400,
        'DP evidence: both evidencePath and uploaded file are present; ambiguous source. ' +
        'Provide exactly one evidence source (file upload OR path reference, not both).',
        'DP_EVIDENCE_AMBIGUOUS'
      );
    }
    if (hasEvidencePath && !dpEvidenceFile) {
      throw createHttpError(
        400,
        'DP evidencePath (path-only reference) is not yet supported for quick-booking DP; ' +
        'upload the file directly or leave evidencePath empty',
        'DP_EVIDENCE_PATH_UNSUPPORTED'
      );
    }
    if (dpEvidenceFile) {
      // Validate once with the existing upload policy; the accepted DTO is reused
      // by the DP receipt writer so the file is not validated/saved twice.
      dpReceiptEvidence = convertFileToEvidence(dpEvidenceFile, validateEvidenceUpload);
    }
  }

  let explicitOrdinaryPaymentPlan: ReturnType<typeof buildOrdinaryPaymentPlan> | null = null;
  if (bookingPaymentExplicit && paymentIntent.mode === 'PAY_BILL') {
    explicitOrdinaryPaymentPlan = buildOrdinaryPaymentPlan({
      intent: paymentIntent,
      propertyId: bookingPropertyId,
      bookingId: 0,
      rules: rulesMap,
      channelType,
      paymentResponsibility,
      paymentMethod: paymentIntent.paymentMethod,
      evidencePath: paymentIntent.evidencePath,
      childOrdinaryTotal: rawChildOrdinaryTotal,
      // OTA_COLLECT file is a voucher; ordinary hotel evidence is hotel-collect only.
      file: paymentResponsibility === 'HOTEL_COLLECT' ? (req.file ?? null) : null,
      validateEvidenceUpload,
      actor: {
        userId: req?.user?.id != null ? String(req.user.id) : '',
        name: String(req?.user?.full_name || req?.user?.username || req?.user?.name || 'PMS'),
        role: req?.user?.role != null ? String(req.user.role) : ''
      },
      headerKey: idempotencyHeaderKey,
      bodyKey: bookingPayload.request_key,
      childCount: rawReservationPayloads.length
    });
  }

  const client = await pool.connect();
  const savedEvidenceKeys: string[] = [];
  let committed = false;
  let commitAttempted = false;
  let discardClient = false;
  try {
    await client.query('BEGIN');

    // ── C: explicit context claim on the booking transaction client ─────────
    const explicitContext = options.explicitContext;
    if (explicitContext) {
      const claimResult = await claimBookingCreateEndpoint(client, explicitContext);
      if (claimResult.kind === 'replay') {
        // Loser: no writers executed. Close the read-only transaction and release.
        try {
          await client.query('ROLLBACK');
        } catch (closeErr: any) {
          discardClient = true;
          console.error('[createCanonicalBooking] claim replay close failed; discarding client:', closeErr?.message || closeErr);
          throw closeErr;
        }
        // finally will release (discardClient=false → normal release)
        return { kind: 'replay', response: claimResult.response, bookingId: claimResult.bookingId };
      }
      // kind === 'claimed' -> proceed with writer path
    }

    const propertyResult = await client.query(
      'SELECT id, property_code, timezone FROM properties WHERE id = $1',
      [bookingPropertyId]
    );
    if (!hasRows(propertyResult)) {
      throw createHttpError(400, 'invalid property_id');
    }
    const propertyCode = String(propertyResult.rows[0].property_code || 'LWG');
    const propertyTimezone = resolvePropertyTimezone(propertyResult.rows[0].timezone);

    const bookingActor = String(req?.user?.full_name || req?.user?.username || req?.user?.name || 'PMS');
    const useGlobalDiscount = hasBookingGlobalDiscountInput(bookingPayload);
    let useBookingLevelPayment = hasBookingLevelPaymentInput(bookingPayload);

    let bookingLevelCash = useBookingLevelPayment
      ? (bookingPayload.amount_paid ?? bookingPayload.initial_payment?.amount ?? 0)
      : null;
    let bookingPaymentEvidencePath = bookingPayload.bukti_bayar_path
      || bookingPayload.initial_payment?.payment_evidence_path
      || null;
    let bookingPaymentMethod = bookingPayload.payment_method
      || bookingPayload.initial_payment?.payment_method
      || null;

    if (bookingPaymentExplicit) {
      if (paymentIntent.mode === 'PAY_BILL') {
        if (!explicitOrdinaryPaymentPlan) {
          throw createHttpError(500, 'Explicit PAY_BILL payment plan was not prepared', 'PAYMENT_PLAN_MISSING');
        }
        useBookingLevelPayment = explicitOrdinaryPaymentPlan.useBookingLevelPayment;
        bookingLevelCash = explicitOrdinaryPaymentPlan.bookingLevelCash;
        bookingPaymentMethod = explicitOrdinaryPaymentPlan.method;
        bookingPaymentEvidencePath = explicitOrdinaryPaymentPlan.evidencePath;
      } else {
        // ADVANCE_PAYMENT / UNPAID: no ordinary booking-level cash, no group payment.
        useBookingLevelPayment = false;
        bookingLevelCash = 0;
        bookingPaymentMethod = paymentIntent.paymentMethod;
        bookingPaymentEvidencePath = null;
      }
    }

    const otaVoucherFile = paymentResponsibility === 'OTA_COLLECT' ? req.file : null;
    if (paymentResponsibility === 'OTA_COLLECT' && !otaVoucherFile) {
      throw createHttpError(400, 'Voucher / bukti booking OTA wajib diunggah untuk OTA Collect');
    }

    // For OTA_COLLECT: canonical hotel amount paid is 0, no payment records created
    if (paymentResponsibility === 'OTA_COLLECT') {
      // Override any payment inputs to ensure zero hotel payment
      bookingLevelCash = 0;
      bookingPaymentMethod = null;
      bookingPaymentEvidencePath = null;
    }

    const bookingRecord = await createBookingParentRecord(client, {
      propertyId: bookingPropertyId,
      propertyCode,
      guestName,
      guestPhone,
      bookerName,
      bookerPhone,
      bookingChannel,
      bookingSource,
      otaSourceId,
      referral,
      channel,
      currencyCode,
      correlationId,
      createdBy: bookingActor,
      paymentResponsibility: paymentResponsibility
    });

    if (otaVoucherFile) {
      const savedOtaVoucher = await saveBookingEvidenceFile(bookingPropertyId, {
        mimetype: otaVoucherFile.mimetype,
        size: otaVoucherFile.size,
        originalname: otaVoucherFile.originalname || 'ota_voucher',
        buffer: otaVoucherFile.buffer
      });
      savedEvidenceKeys.push(savedOtaVoucher.storageKey);

      await client.query(
        `INSERT INTO booking_evidences (
           property_id,
           booking_id,
           evidence_type,
           storage_key,
           original_filename,
           mime_type,
           file_size_bytes,
           note,
           is_active,
           uploaded_by_user_id,
           uploaded_by_name_snapshot,
           uploaded_by_role_snapshot,
           uploaded_at,
           created_at,
           updated_at
         ) VALUES ($1, $2, 'OTA_VOUCHER', $3, $4, $5, $6, $7, TRUE, $8, $9, $10, NOW(), NOW(), NOW())`,
        [
          bookingPropertyId,
          Number(bookingRecord.id),
          savedOtaVoucher.storageKey,
          otaVoucherFile.originalname || 'ota_voucher',
          otaVoucherFile.mimetype,
          savedOtaVoucher.fileSizeBytes,
          'Voucher / bukti booking OTA saat reservasi',
          req?.user?.id != null ? String(req.user.id) : null,
          bookingActor,
          req?.user?.role != null ? String(req.user.role) : null
        ]
      );
    }

    const normalizedChildren: any[] = [];
    for (let index = 0; index < rawReservationPayloads.length; index += 1) {
      const child = rawReservationPayloads[index] || {};
      const roomId = Number(child.room_id);
      if (!Number.isFinite(roomId) || roomId <= 0) {
        throw createHttpError(400, `reservations[${index}].room_id is required`);
      }

      const checkIn = normalizeHotelDate(child.check_in);
      if (!checkIn) {
        throw createHttpError(400, `reservations[${index}].check_in is invalid`);
      }

      const checkOut = normalizeHotelDate(child.check_out);
      if (!checkOut) {
        throw createHttpError(400, `reservations[${index}].check_out is invalid`);
      }

      const stayType = child.stay_type || child.stayType || 'OVERNIGHT';
      let startAt = child.start_at || child.startAt || null;
      let endAt = child.end_at || child.endAt || null;
      if (stayType === 'DAY_USE') {
        if (checkOut < checkIn) {
          throw createHttpError(400, `reservations[${index}].check_out must be on or after check_in for day use`);
        }
        try {
          const interval = validateDayUseInterval(startAt, endAt, propertyTimezone);
          startAt = interval.startAt;
          endAt = interval.endAt;
        } catch (err: any) {
          if (err instanceof DayUseIntervalError) {
            throw createHttpError(400, `reservations[${index}].${err.message}`, err.code);
          }
          throw err;
        }
      } else {
        if (checkOut <= checkIn) {
          throw createHttpError(400, `reservations[${index}].check_out must be after check_in`);
        }
      }

      let childBilling;
      try {
        childBilling = buildChildReservationBilling({
          subtotalAmount: child.subtotal_amount ?? child.subtotalAmount,
          totalPrice: child.total_price ?? child.totalPrice,
          stayCharges: child.stay_charges || child.stayCharges || (index === 0 ? bookingPayload.stay_charges : []) || [],
          discountType: useGlobalDiscount ? null : (child.discount_type || child.discountType),
          discountValue: useGlobalDiscount ? 0 : (child.discount_value ?? child.discountValue),
          discountPercent: useGlobalDiscount ? 0 : (child.discount_percent ?? child.discountPercent),
          discountAmount: useGlobalDiscount ? 0 : (child.discount_amount ?? child.discountAmount),
          discountReason: useGlobalDiscount ? null : (child.discount_reason || child.discountReason || bookingPayload.discount_reason),
          amountPaid: paymentResponsibility === 'OTA_COLLECT' || explicitNonOrdinaryPayment
            ? 0
            : useBookingLevelPayment
              ? 0
              : (child.amount_paid ?? (index === 0 ? (bookingPayload.amount_paid || bookingPayload.initial_payment?.amount || 0) : 0))
        });
      } catch (err: any) {
        if (err instanceof ReservationBillingError) {
          throw createHttpError(err.statusCode, `reservations[${index}]: ${err.message}`, err.code);
        }
        throw err;
      }

      normalizedChildren.push({
        index,
        roomId,
        checkIn,
        checkOut,
        stayType,
        startAt,
        endAt,
        guestId: child.guest_id || child.guestId || bookingPayload.guest_id || null,
        guestName: String(child.guest_name || guestName).trim() || guestName,
        guestPhone: Object.prototype.hasOwnProperty.call(child, 'guest_phone')
          ? String(child.guest_phone || '').trim() || guestPhone
          : guestPhone,
        guestSegment: normalizeGuestSegmentValue(child.guest_segment || guestSegment),
        bookerName: child.booker_name || child.bookerName || bookerName,
        bookerPhone: child.booker_phone || child.bookerPhone || bookerPhone,
        otaSourceId: child.ota_source_id || child.otaSourceId || otaSourceId,
        referral: child.referral || referral,
        bookingType: normalizeBookingSourceValue(child.booking_type || child.bookingType || bookingSource),
        totalPrice: childBilling.discountBase,
        subtotalAmount: childBilling.roomGross,
        roomGross: childBilling.roomGross,
        stayGross: childBilling.stayGross,
        discountBase: childBilling.discountBase,
        taxAmount: Number(child.tax_amount ?? child.taxAmount ?? 0),
        serviceAmount: Number(child.service_amount ?? child.serviceAmount ?? 0),
        isManualOverride: Boolean(child.is_manual_override || child.isManualOverride),
        manualOverrideReason: child.manual_override_reason ? String(child.manual_override_reason).trim() : null,
        discountAmount: childBilling.discount,
        discountPercent: childBilling.discountPercent,
        discountType: childBilling.discountType,
        discountValue: childBilling.discountValue,
        discountReason: childBilling.reason,
        amountPaid: paymentResponsibility === 'OTA_COLLECT' || explicitNonOrdinaryPayment
          ? 0
          : useBookingLevelPayment
            ? 0
            : Number(child.amount_paid ?? (index === 0 ? (bookingPayload.amount_paid || bookingPayload.initial_payment?.amount || 0) : 0)),
        paymentMethod: paymentResponsibility === 'OTA_COLLECT'
          ? null
          : child.payment_method || child.paymentMethod || (index === 0 ? (bookingPayload.payment_method || bookingPayload.initial_payment?.payment_method) : null) || 'CASH',
        paymentStatus: paymentResponsibility === 'OTA_COLLECT' || useBookingLevelPayment || explicitNonOrdinaryPayment
          ? null
          : (child.payment_status || null),
        attachPaymentEvidence: false,
        bookingPaymentGroupId: null,
        bookingPaymentReferenceCode: null,
        stayCharges: child.stay_charges || child.stayCharges || (index === 0 ? bookingPayload.stay_charges : []) || [],
        quantity: (() => {
          const q = toPositiveInteger(child.qty ?? child.quantity ?? 1, 1);
          if (q > 1) {
            throw createHttpError(400,
              'Satu reservasi kamar hanya dapat menggunakan 1 kamar fisik. Gunakan Tambah Kamar untuk reservasi beberapa kamar.',
              'RESERVATION_QUANTITY_UNSUPPORTED');
          }
          return q;
        })(),
        ktpPath: child.ktp_path || bookingPayload.ktp_path || null,
        identityNumber: child.identity_number || bookingPayload.identity_number || null,
        hasValidIdentity: Boolean(child.has_valid_identity || child.hasValidIdentity || bookingPayload.has_valid_identity || child.ktp_path || bookingPayload.ktp_path || child.identity_number || bookingPayload.identity_number),
        buktiBayarPath: child.bukti_bayar_path || (index === 0 ? (bookingPayload.bukti_bayar_path || bookingPayload.initial_payment?.payment_evidence_path) : null) || null,
        roomType: null,
        roomTypeId: null,
        roomPropertyId: null,
        roomTypeIdSnapshot: null,
        roomTypeCodeSnapshot: null,
        roomTypeNameSnapshot: null,
        roomCategoryIdSnapshot: null,
        roomCategoryCodeSnapshot: null,
        roomCategoryNameSnapshot: null,
        classificationSnapshotSource: 'CANONICAL_ROOM_MASTER',
        specialRequests: normalizeSpecialRequests(
          child.special_requests ?? child.specialRequests ?? bookingPayload.special_requests
        ),
        ratePlanId: (child.rate_plan_id || child.ratePlanId) ? Number(child.rate_plan_id || child.ratePlanId) : null,
        discountSource: useGlobalDiscount ? 'GLOBAL_DISCOUNT' : 'RESERVATION_DISCOUNT',
        submittedRoomGross: childBilling.roomGross,
        submittedDiscountType: useGlobalDiscount ? null : (child.discount_type || child.discountType),
        submittedDiscountValue: useGlobalDiscount ? 0 : (child.discount_value ?? child.discountValue),
        submittedDiscountPercent: useGlobalDiscount ? 0 : (child.discount_percent ?? child.discountPercent),
        submittedDiscountAmount: useGlobalDiscount ? 0 : (child.discount_amount ?? child.discountAmount),
        submittedDiscountReason: useGlobalDiscount ? null : (child.discount_reason || child.discountReason || bookingPayload.discount_reason),
        breakfastItems: normalizeBreakfastSelectionItems(child.breakfast_items ?? child.breakfastItems),
        breakfastPackageMeta: normalizeBreakfastPackageMeta(child.breakfast_package_meta ?? child.breakfastPackageMeta),
        canonicalQuote: null as PriceQuoteResult | null
      });
    }

    let bookingGlobalDiscount: ReturnType<typeof buildBookingGlobalDiscount> | null = null;

    const roomKeyMap = new Map<string, { ident: RoomTypeIdentity; date: string; delta: number }>();
    const duplicatePairs: Array<[number, number]> = [];
    const roomWindows = new Map<number, Array<{ start: string; end: string; index: number }>>();

    normalizedChildren.sort((a, b) => a.roomId - b.roomId);

    for (const child of normalizedChildren) {
      const roomRow = await client.query(
        `SELECT r.id AS room_id, r.room_number, r.status AS room_status,
                r.room_type_id AS canonical_room_type_id,
                rt.code AS room_type_code,
                COALESCE(rt.name, r.name) AS room_type,
                rc.id AS room_category_id,
                rc.code AS room_category_code,
                rc.name AS room_category_name,
                p.id AS property_id, p.property_code,
                r.is_active AS room_is_active,
                rt.is_active AS room_type_is_active
         FROM rooms r
          JOIN room_types rt ON rt.id = r.room_type_id
         LEFT JOIN room_categories rc
           ON rc.id = rt.room_category_id AND rc.property_id = rt.property_id
         JOIN properties p ON p.id = r.property_id
          WHERE r.id = $1
          FOR UPDATE OF r`,
        [child.roomId]
      );

      if (!hasRows(roomRow)) {
        throw createHttpError(409, `room ${child.roomId} not found`);
      }

      const roomInfo = roomRow.rows[0];
      const roomPropertyId = Number(roomInfo.property_id);
      if (bookingPropertyId !== roomPropertyId) {
        throw createHttpError(409, `room ${child.roomId} does not belong to property ${bookingPropertyId}`);
      }

      if (roomInfo.room_is_active === false || roomInfo.room_type_is_active === false) {
        throw createHttpError(409, `room ${child.roomId} or its room type is inactive in Room Master and cannot accept new bookings`);
      }

      if (!isRoomStatusSellable(roomInfo.room_status)) {
        throw createHttpError(409, `room ${child.roomId} is not sellable: status=${roomInfo.room_status}`);
      }

      const blockCheckOut = child.stayType === 'DAY_USE' && (!child.checkOut || child.checkOut === child.checkIn)
        ? addHotelDays(child.checkIn, 1)
        : child.checkOut;
      if (!blockCheckOut) {
        throw createHttpError(400, `room ${child.roomId} has an invalid operational-block date range`);
      }
      const blockOverlap = await findActiveOperationalBlockOverlap(client, child.roomId, child.checkIn, blockCheckOut);
      if (hasRows(blockOverlap)) {
        throw createHttpError(
          409,
          `Kamar ${roomInfo.room_number || child.roomId} diblokir untuk tanggal ${child.checkIn} s/d ${child.checkOut || child.checkIn}`,
          'ROOM_OPERATIONAL_BLOCK'
        );
      }

      child.roomType = String(roomInfo.room_type || '');
      if (!child.roomType) {
        throw createHttpError(409, `room type missing for room ${child.roomId}`);
      }
      const canonicalRoomTypeId = Number(roomInfo.canonical_room_type_id);
      if (!Number.isFinite(canonicalRoomTypeId) || canonicalRoomTypeId <= 0) {
        throw createHttpError(409, `room ${child.roomId} is missing canonical room_type_id link`);
      }
      child.roomTypeId = canonicalRoomTypeId;
      child.roomPropertyId = roomPropertyId;
      child.roomTypeIdSnapshot = canonicalRoomTypeId;
      child.roomTypeCodeSnapshot = String(roomInfo.room_type_code || '').trim() || null;
      child.roomTypeNameSnapshot = String(roomInfo.room_type || '').trim() || null;
      child.roomCategoryIdSnapshot = roomInfo.room_category_id ? Number(roomInfo.room_category_id) : null;
      child.roomCategoryCodeSnapshot = roomInfo.room_category_code ? String(roomInfo.room_category_code).trim() : null;
      child.roomCategoryNameSnapshot = roomInfo.room_category_name ? String(roomInfo.room_category_name).trim() : null;

      const windowList = roomWindows.get(child.roomId) || [];
      for (const existingWindow of windowList) {
        if (existingWindow.start < child.checkOut && existingWindow.end > child.checkIn) {
          duplicatePairs.push([existingWindow.index, child.index]);
        }
      }
      windowList.push({ start: child.checkIn, end: child.checkOut, index: child.index });
      roomWindows.set(child.roomId, windowList);

      const overlapResult = await findActiveRoomOverlap(
        client,
        child.roomId,
        child.checkIn,
        child.checkOut,
        null,
        {
          stayType: child.stayType,
          startAt: child.startAt,
          endAt: child.endAt,
          bufferMinutes: 60,
          propertyTimezone
        }
      );
      if (hasRows(overlapResult)) {
        const conflict = overlapResult.rows[0];
        const conflictDetails = overlapResult.rows.map((r: any) => ({
          reservation_id: r.id,
          booking_number: r.booking_number || r.id,
          check_in: r.check_in ? hotelDateKey(r.check_in) : child.checkIn,
          check_out: r.check_out ? hotelDateKey(r.check_out) : child.checkOut,
          status: r.status
        }));
        const err = createHttpError(
          409,
          `Kamar ${roomInfo.room_number || child.roomId} sudah terisi untuk tanggal ${child.checkIn} s/d ${child.checkOut} (Konflik dengan reservasi ${conflict.booking_number || conflict.id})`,
          'ROOM_OVERLAP'
        );
        (err as any).conflictDetails = conflictDetails;
        throw err;
      }

      const ident: RoomTypeIdentity = {
        roomTypeId: canonicalRoomTypeId,
        roomTypeName: child.roomType
      };

      const dates = child.stayType === 'DAY_USE' ? [] : enumerateHotelDates(child.checkIn, child.checkOut);
      for (const stayDate of dates) {
        const key = availabilityMapKey(ident, stayDate);
        const current = roomKeyMap.get(key);
        if (current) {
          current.delta += 1;
        } else {
          roomKeyMap.set(key, { ident, date: stayDate, delta: 1 });
        }
      }
    }

    if (duplicatePairs.length > 0) {
      throw createHttpError(409, `duplicate room assignment within same booking for room ${duplicatePairs[0][0] + 1} and ${duplicatePairs[0][1] + 1}`);
    }

    for (const child of normalizedChildren) {
      let quote: PriceQuoteResult | null = null;
      try {
        quote = normalizeQuoteToCommercialRoomGross(await calculatePriceQuote(client, {
          property_id: bookingPropertyId,
          room_type_id: child.roomTypeId!,
          rate_plan_id: child.ratePlanId || undefined,
          check_in: child.checkIn,
          check_out: child.checkOut,
          stay_type: child.stayType
        }));
        child.canonicalQuote = quote;
      } catch (quoteErr: any) {
        child.canonicalQuote = null;
        if (!child.isManualOverride) {
          throw createHttpError(
            400,
            quoteErr?.message || 'Tarif kamar tidak dapat dihitung. Periksa tipe kamar dan rate plan, lalu coba lagi.',
            CANONICAL_PRICE_QUOTE_FAILED
          );
        }
        console.warn('[createCanonicalBooking] Note: price quote snapshot fallback', quoteErr);
      }

      try {
        child.roomGross = resolveAuthoritativeRoomGross({
          isManualOverride: child.isManualOverride,
          frontendRoomGross: child.submittedRoomGross,
          quoteRoomSubtotal: quote?.room_subtotal,
          quoteAvailable: Boolean(quote)
        });
      } catch (err: any) {
        if (err instanceof CanonicalPriceQuoteError) {
          throw createHttpError(err.statusCode, err.message, err.code);
        }
        throw err;
      }
      child.subtotalAmount = child.roomGross;
      const extraBfGross = Math.max(0, Number(child.breakfastPackageMeta?.extra_charge_total || 0));
      child.discountBase = Number(child.roomGross || 0) + Number(child.stayGross || 0) + extraBfGross;
    }

    normalizedChildren.sort((a, b) => a.index - b.index);

    if (useGlobalDiscount) {
      try {
        bookingGlobalDiscount = buildBookingGlobalDiscount({
          childGrosses: normalizedChildren.map((childRow) => childRow.discountBase),
          discountType: bookingPayload.global_discount_type ?? bookingPayload.globalDiscountType,
          discountValue: bookingPayload.global_discount_value ?? bookingPayload.globalDiscountValue,
          discountPercent: bookingPayload.global_discount_percent ?? bookingPayload.globalDiscountPercent,
          discountAmount: bookingPayload.global_discount_amount ?? bookingPayload.globalDiscountAmount,
          discountReason: bookingPayload.global_discount_reason ?? bookingPayload.globalDiscountReason
        });
      } catch (err: any) {
        if (err instanceof ReservationBillingError) {
          throw createHttpError(err.statusCode, err.message, err.code);
        }
        throw err;
      }

      for (let childIndex = 0; childIndex < normalizedChildren.length; childIndex += 1) {
        const allocated = Number(bookingGlobalDiscount.allocations[childIndex] || 0);
        const childRow = normalizedChildren[childIndex];
        childRow.discountAmount = allocated;
        childRow.discountPercent =
          bookingGlobalDiscount.discountType === 'PERCENTAGE'
            ? Number(bookingGlobalDiscount.discountPercent || bookingGlobalDiscount.discountValue || 0)
            : 0;
        childRow.discountType = bookingGlobalDiscount.discountType;
        childRow.discountValue =
          bookingGlobalDiscount.discountType === 'PERCENTAGE'
            ? Number(bookingGlobalDiscount.discountPercent || bookingGlobalDiscount.discountValue || 0)
            : allocated;
        childRow.discountReason = bookingGlobalDiscount.reason;
        childRow.totalPrice = Math.max(0, Number(childRow.discountBase || 0) - allocated);
        childRow.globalDiscountAllocated = allocated;
      }

      await client.query(
        `UPDATE bookings
         SET global_discount_type = $1,
             global_discount_value = $2,
             global_discount_amount = $3,
             global_discount_reason = $4,
             global_discount_gross_before = $5,
             global_discount_net_after = $6,
             updated_at = NOW()
         WHERE id = $7`,
        [
          bookingGlobalDiscount.discountType,
          bookingGlobalDiscount.discountValue,
          bookingGlobalDiscount.discount,
          bookingGlobalDiscount.reason,
          bookingGlobalDiscount.gross,
          bookingGlobalDiscount.net,
          Number(bookingRecord.id)
        ]
      );
      bookingRecord.global_discount_type = bookingGlobalDiscount.discountType;
      bookingRecord.global_discount_value = bookingGlobalDiscount.discountValue;
      bookingRecord.global_discount_amount = bookingGlobalDiscount.discount;
      bookingRecord.global_discount_reason = bookingGlobalDiscount.reason;
      bookingRecord.global_discount_gross_before = bookingGlobalDiscount.gross;
      bookingRecord.global_discount_net_after = bookingGlobalDiscount.net;
    } else {
      for (const childRow of normalizedChildren) {
        try {
          const rebuilt = buildChildReservationBilling({
            subtotalAmount: childRow.roomGross,
            stayCharges: childRow.stayCharges,
            discountType: childRow.submittedDiscountType,
            discountValue: childRow.submittedDiscountValue,
            discountPercent: childRow.submittedDiscountPercent,
            discountAmount: childRow.submittedDiscountAmount,
            discountReason: childRow.submittedDiscountReason,
            amountPaid: childRow.amountPaid
          });
          const extraBfGross = Math.max(0, Number(childRow.breakfastPackageMeta?.extra_charge_total || 0));
          childRow.stayGross = rebuilt.stayGross;
          childRow.discountBase = rebuilt.discountBase + extraBfGross;
          childRow.discountAmount = rebuilt.discount;
          childRow.discountPercent = rebuilt.discountPercent;
          childRow.discountType = rebuilt.discountType;
          childRow.discountValue = rebuilt.discountValue;
          childRow.discountReason = rebuilt.reason;
          childRow.totalPrice = rebuilt.netTotal + extraBfGross;
        } catch (err: any) {
          if (err instanceof ReservationBillingError) {
            throw createHttpError(err.statusCode, `reservations[${childRow.index}]: ${err.message}`, err.code);
          }
          throw err;
        }
      }
    }

    const useGroupPayment =
      useBookingLevelPayment &&
      bookingLevelCash > 0 &&
      normalizedChildren.length >= 2;

    if (useBookingLevelPayment && !useGroupPayment) {
      const childNets = normalizedChildren.map((childRow) => (
        Math.max(0, Number(childRow.discountBase || 0) - Number(childRow.discountAmount || 0))
      ));
      const paymentAllocation = allocateBookingPaymentToChildren(childNets, bookingLevelCash);
      if (paymentAllocation.bookingCash > paymentAllocation.bookingNet) {
        throw createHttpError(400, 'Nominal pembayaran melebihi sisa tagihan', 'OVERPAYMENT_NOT_ALLOWED');
      }

      const paymentGroupId = `QB-PAY-${bookingRecord.id}-${correlationId || Date.now()}`;
      let evidenceAttached = false;
      for (let childIndex = 0; childIndex < normalizedChildren.length; childIndex += 1) {
        const allocated = Number(paymentAllocation.allocations[childIndex] || 0);
        const childRow = normalizedChildren[childIndex];
        childRow.amountPaid = allocated;
        childRow.paymentStatus = null;
        childRow.paymentMethod = bookingPaymentMethod || childRow.paymentMethod || 'CASH';
        if (allocated > 0) {
          childRow.bookingPaymentGroupId = paymentGroupId;
          childRow.bookingPaymentReferenceCode = paymentGroupId;
          if (!evidenceAttached) {
            childRow.attachPaymentEvidence = true;
            evidenceAttached = true;
          }
        }
      }
    }

    normalizedChildren.sort((a, b) => a.roomId - b.roomId);

    const lockKeys = Array.from(roomKeyMap.values()).sort((a, b) => {
      const typeComparison = requireCanonicalRoomTypeId(a.ident, 'booking lock sort') - requireCanonicalRoomTypeId(b.ident, 'booking lock sort');
      if (typeComparison !== 0) {
        return typeComparison;
      }
      return a.date.localeCompare(b.date);
    });

    const availabilityRows = await lockCanonicalAvailabilityRows(
      client,
      lockKeys.map(k => ({
        roomTypeId: requireCanonicalRoomTypeId(k.ident, `booking availability row for ${k.date}`),
        roomTypeName: k.ident.roomTypeName,
        date: k.date
      }))
    );

    for (const key of lockKeys) {
      const availability = availabilityRows.get(availabilityMapKey(key.ident, key.date));
      if (!availability) {
        throw createHttpError(409, `availability row missing for ${key.ident.roomTypeName} on ${key.date}`);
      }

      const blockedCount = await getBlockedRoomsCountForTypeAndDate(
        client,
        requireCanonicalRoomTypeId(key.ident, `booking availability on ${key.date}`),
        key.date
      );
      const sellableCapacity = availability.totalRooms - blockedCount;

      if (availability.reservedQty + key.delta > sellableCapacity) {
        throw createHttpError(
          409,
          `Not enough availability for ${key.ident.roomTypeName} on ${key.date} (available=${Math.max(0, sellableCapacity - availability.reservedQty)}, requested=${key.delta})`
        );
      }
    }

    for (const key of lockKeys) {
      await mutateCanonicalAvailabilityRow(
        client,
        availabilityRows.get(availabilityMapKey(key.ident, key.date))!,
        key.delta
      );
    }

    const insertedChildren: any[] = [];
    let bookingLegacyNumber: string | null = null;
    for (const child of normalizedChildren) {
      let stayingGuestId: number | null = null;
      const inserted = await createChildReservationRecord(client, {
        bookingId: Number(bookingRecord.id),
        bid: String(bookingRecord.bid),
        bookingSource,
        child,
        staySequence: child.index + 1,
        correlationId,
        bookingLegacyNumber
      });

      if (!bookingLegacyNumber) {
        bookingLegacyNumber = inserted.bookingNumber;
        await client.query(
          `UPDATE bookings
           SET legacy_booking_number = $1,
               updated_at = NOW()
           WHERE id = $2`,
          [bookingLegacyNumber, Number(bookingRecord.id)]
        );
      }

      const bookingPropertyId = Number(bookingRecord.property_id || 1);
      const roomGross = Math.max(0, Math.round(Number(child.roomGross ?? inserted.reservation.subtotal_amount ?? 0)));
      const stayLineGrosses = stayChargeLineGrosses(child.stayCharges);
      const discountAllocation = allocateCommercialDiscount(roomGross, stayLineGrosses, child.discountAmount);

      if (roomGross > 0) {
        const rcRes = await client.query(
          `INSERT INTO folio_entries (reservation_id, property_id, entry_type, source_type, description, amount, base_amount, unit_price, quantity, direction)
           VALUES ($1, $2, $3, $4, $5, $6, $6, $6, 1, 'DEBIT') RETURNING id`,
          [inserted.reservation.id, bookingPropertyId, 'ROOM_CHARGE', 'ROOM_CHARGE', 'Reservasi kamar', roomGross]
        );
        if ((rcRes.rowCount ?? 0) > 0) {
          try {
            await projectFolioEntryToTransaction(client, rcRes.rows[0].id, {
              propertyId: bookingPropertyId,
              discountAmount: discountAllocation.roomDiscount
            });
          } catch (e: any) {
            console.warn('[Transactions] Room charge projection warning:', e.message);
          }
        }
      }

      const stayChargesList = Array.isArray(child.stayCharges) ? child.stayCharges : [];
      const stayDurationNights = child.stayType === 'DAY_USE' ? 1 : Math.max(1, enumerateHotelDates(child.checkIn, child.checkOut).length);
      const roomSubtotal = roomGross;

      for (let scIndex = 0; scIndex < stayChargesList.length; scIndex += 1) {
        const sc = stayChargesList[scIndex];
        const scType = sc.charge_type || sc.chargeType || 'EXTRA_BED';
        const scQuantity = Math.max(1, Number(sc.quantity || 1));
        let scDesc = sc.description || sc.name || `Biaya tambahan: ${scType}`;
        let ruleId: number | null = sc.rule_id ? Number(sc.rule_id) : null;
        let ruleCodeSnapshot: string | null = sc.rule_code_snapshot || sc.code || null;
        let ruleNameSnapshot: string | null = sc.rule_name_snapshot || sc.name || null;
        let calcMethodSnapshot: string | null = sc.calculation_method_snapshot || null;
        let isOverride = Boolean(sc.is_override);
        let originalRuleAmount: number | null = null;
        let overrideAmount: number | null = null;
        let overrideReason: string | null = sc.override_reason ? String(sc.override_reason).trim() : null;
        let baseUnitPrice = 0;

        // Resolve rule if rule_id or code provided
        let rule: any = null;
        if (ruleId) {
          const rRes = await client.query('SELECT * FROM stay_charge_rules WHERE id = $1', [ruleId]);
          if ((rRes.rowCount ?? 0) > 0) rule = rRes.rows[0];
        }

        if (rule) {
          ruleCodeSnapshot = rule.code;
          ruleNameSnapshot = rule.name;
          calcMethodSnapshot = rule.charge_method;
          if (!sc.description && !sc.name) scDesc = rule.name;

          let ruleAuthoritativeAmount = 0;
          if (rule.charge_method === 'FIXED_AMOUNT') {
            ruleAuthoritativeAmount = Number(rule.default_amount || 0);
          } else if (rule.charge_method === 'FREE') {
            ruleAuthoritativeAmount = 0;
          } else if (rule.charge_method === 'MANUAL') {
            ruleAuthoritativeAmount = Number(sc.unit_price || sc.amount || 0);
          } else if (rule.charge_method === 'FULL_NIGHT') {
            const applicableRate = (stayDurationNights > 0) ? (roomSubtotal / stayDurationNights) : roomSubtotal;
            ruleAuthoritativeAmount = applicableRate;
          } else if (rule.charge_method === 'PERCENTAGE_OF_NIGHTLY_RATE') {
            const applicableRate = (stayDurationNights > 0) ? (roomSubtotal / stayDurationNights) : roomSubtotal;
            ruleAuthoritativeAmount = Math.round((applicableRate * Number(rule.percentage_rate || 0)) / 100);
          }

          if (rule.charge_method !== 'MANUAL') {
            const requestedPrice = sc.override_amount !== undefined
              ? Number(sc.override_amount)
              : (sc.is_override && sc.unit_price !== undefined ? Number(sc.unit_price) : undefined);

            if (sc.is_override || (requestedPrice !== undefined && requestedPrice !== ruleAuthoritativeAmount)) {
              if (!overrideReason) {
                throw new Error('Alasan override harga wajib diisi');
              }
              isOverride = true;
              originalRuleAmount = ruleAuthoritativeAmount;
              overrideAmount = requestedPrice!;
              baseUnitPrice = requestedPrice!;
            } else {
              baseUnitPrice = ruleAuthoritativeAmount;
            }
          } else {
            baseUnitPrice = ruleAuthoritativeAmount;
          }
        } else {
          baseUnitPrice = Number(sc.unit_price || sc.amount || 0);
        }

        const scAmount = baseUnitPrice * scQuantity;
        if (scAmount >= 0) {
          const revCategory = scType === 'PENALTY' ? 'OTHER_INCOME' : 'ROOM_SALES';
          const folioScRes = await client.query(
            `INSERT INTO folio_entries (
              reservation_id, property_id, entry_type, source_type, source_id,
              rule_id, rule_code_snapshot, rule_name_snapshot, calculation_method_snapshot,
              description, amount, direction, base_amount, unit_price, quantity,
              tax_amount, service_amount, status, notes,
              is_override, original_rule_amount, override_amount, override_reason, override_by, override_at,
              revenue_category, actor_name_snapshot, actor_role_snapshot
            ) VALUES (
              $1, $2, $3, $4, $5,
              $6, $7, $8, $9,
              $10, $11, 'DEBIT', $12, $13, $14,
              0, 0, 'POSTED', $15,
              $16, $17, $18, $19, $20, $21,
              $22, $23, $24
            ) RETURNING id`,
            [
              inserted.reservation.id,
              bookingPropertyId,
              scType,
              scType,
              ruleId ? String(ruleId) : null,
              ruleId,
              ruleCodeSnapshot,
              ruleNameSnapshot,
              calcMethodSnapshot,
              scDesc,
              scAmount,
              scAmount,
              baseUnitPrice,
              scQuantity,
              sc.notes || sc.note || null,
              isOverride,
              originalRuleAmount,
              overrideAmount,
              overrideReason,
              isOverride ? 'Front Desk' : null,
              isOverride ? new Date() : null,
              revCategory,
              'Front Desk',
              'STAFF'
            ]
          );
          if ((folioScRes.rowCount ?? 0) > 0) {
            try {
              await projectFolioEntryToTransaction(client, folioScRes.rows[0].id, {
                propertyId: bookingPropertyId,
                discountAmount: discountAllocation.stayDiscounts[scIndex] || 0
              });
            } catch (e: any) {
              console.warn('[Transactions] Stay charge projection warning:', e.message);
            }
          }
        }
      }

      if (Number(child.discountAmount || 0) > 0) {
        const isGlobalDiscount = child.discountSource === 'GLOBAL_DISCOUNT';
        const discountDesc = isGlobalDiscount
          ? (child.discountReason ? `Diskon Keseluruhan: ${child.discountReason}` : 'Diskon Keseluruhan')
          : (child.discountReason ? `Diskon: ${child.discountReason}` : 'Diskon Reservasi');
        if (isGlobalDiscount) {
          await client.query(
            `INSERT INTO folio_entries (
               reservation_id, property_id, entry_type, source_type, source_id, description, amount, direction
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'CREDIT')`,
            [
              inserted.reservation.id,
              bookingPropertyId,
              'DISCOUNT',
              'GLOBAL_DISCOUNT',
              String(bookingRecord.id),
              discountDesc,
              Number(child.discountAmount || 0)
            ]
          );
        } else {
          await client.query(
            `INSERT INTO folio_entries (reservation_id, property_id, entry_type, description, amount, direction)
             VALUES ($1, $2, $3, $4, $5, 'CREDIT')`,
            [inserted.reservation.id, bookingPropertyId, 'DISCOUNT', discountDesc, Number(child.discountAmount || 0)]
          );
        }
      }

      if (Number(child.amountPaid || 0) > 0) {
        const pMethod = child.paymentMethod || 'CASH';
        const groupedBookingPayment = Boolean(child.bookingPaymentGroupId);
        const pTxRes = await client.query(
          groupedBookingPayment
            ? `INSERT INTO payment_transactions (
                 reservation_id, transaction_type, amount, payment_method, reference_code, correction_group_id,
                 status, created_by, created_at, booking_id, scope
               ) VALUES ($1, 'PAYMENT', $2, $3, $4, $5, 'SUCCESS', 'PMS', CURRENT_TIMESTAMP, $6, 'ROOM_RESERVATION')
               RETURNING id`
            : `INSERT INTO payment_transactions (
                 reservation_id, transaction_type, amount, payment_method, status, created_by, created_at, booking_id, scope
               ) VALUES ($1, 'PAYMENT', $2, $3, 'SUCCESS', 'PMS', CURRENT_TIMESTAMP, $4, 'ROOM_RESERVATION')
               RETURNING id`,
          groupedBookingPayment
            ? [
              inserted.reservation.id,
              Number(child.amountPaid || 0),
              pMethod,
              child.bookingPaymentReferenceCode,
              child.bookingPaymentGroupId,
              bookingRecord.id
            ]
            : [inserted.reservation.id, Number(child.amountPaid || 0), pMethod, bookingRecord.id]
        );
        const pTxId = pTxRes.rows[0].id;

        const shouldAttachEvidence = groupedBookingPayment
          ? Boolean(child.attachPaymentEvidence)
          : Boolean(child.buktiBayarPath);
        const evidencePath = shouldAttachEvidence
          ? (child.buktiBayarPath || (groupedBookingPayment ? bookingPaymentEvidencePath : null))
          : null;
        if (evidencePath) {
          await client.query(
            `INSERT INTO payment_evidences (
               property_id, reservation_id, payment_transaction_id, evidence_type, storage_key, original_filename,
               mime_type, file_size_bytes, note, is_active, uploaded_by_name_snapshot, created_at, updated_at
             ) VALUES ($1, $2, $3, 'RECEIPT', $4, $5, 'image/jpeg', 0, 'Bukti bayar saat reservasi', TRUE, 'Front Office', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [
              bookingPropertyId,
              inserted.reservation.id,
              pTxId,
              evidencePath,
              path.basename(evidencePath)
            ]
          );
        } else if (shouldAttachEvidence && req.file) {
          const fileBuffer = req.file.buffer;
          const validation = validateEvidenceUpload({
            mimetype: req.file.mimetype,
            size: req.file.size,
            originalname: req.file.originalname,
            buffer: fileBuffer
          });
          if (!validation.valid) {
            throw createHttpError(400, validation.error || 'File bukti pembayaran tidak valid', validation.code || 'EVIDENCE_INVALID');
          }
          const savedEvidence = await saveEvidenceFile(bookingPropertyId, {
            mimetype: req.file.mimetype,
            size: req.file.size,
            originalname: req.file.originalname || '',
            buffer: fileBuffer
          });
          savedEvidenceKeys.push(savedEvidence.storageKey);
          await client.query(
            `INSERT INTO payment_evidences (
               property_id, reservation_id, payment_transaction_id, evidence_type, storage_key, original_filename,
               mime_type, file_size_bytes, note, is_active, uploaded_by_name_snapshot, created_at, updated_at
             ) VALUES ($1, $2, $3, 'RECEIPT', $4, $5, $6, $7, 'Bukti bayar saat reservasi', TRUE, $8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [
              bookingPropertyId,
              inserted.reservation.id,
              pTxId,
              savedEvidence.storageKey,
              req.file.originalname || 'payment_evidence',
              req.file.mimetype,
              savedEvidence.fileSizeBytes,
              bookingActor
            ]
          );
        }

        if (groupedBookingPayment) {
          await client.query(
            `INSERT INTO folio_entries (
               reservation_id, property_id, entry_type, source_type, source_id, description, amount, direction, correction_group_id
             ) VALUES ($1, $2, 'PAYMENT', 'BOOKING_PAYMENT', $3, $4, $5, 'CREDIT', $6)`,
            [
              inserted.reservation.id,
              bookingPropertyId,
              String(bookingRecord.id),
              `Pembayaran awal (${pMethod})`,
              Number(child.amountPaid || 0),
              child.bookingPaymentGroupId
            ]
          );
        } else {
          await client.query(
            `INSERT INTO folio_entries (reservation_id, property_id, entry_type, description, amount, direction)
             VALUES ($1, $2, $3, $4, $5, 'CREDIT')`,
            [inserted.reservation.id, bookingPropertyId, 'PAYMENT', `Pembayaran awal (${pMethod})`, Number(child.amountPaid || 0)]
          );
        }
      }

      try {
        stayingGuestId = child.guestId
          ? Number(child.guestId)
          : (child.guest_id
            ? Number(child.guest_id)
            : (req.body.guest_id
              ? Number(req.body.guest_id)
              : (req.body.guestId ? Number(req.body.guestId) : null)));

        const guestSegmentVal = child.guestSegment || req.body.guest_segment || 'Reguler';
        const bPlace = child.birthPlace || child.birth_place || req.body.birth_place || null;
        const bDate = child.birthDate || child.birth_date || req.body.birth_date || null;
        const gGender = (child.gender === 'MALE' || child.gender === 'FEMALE' || req.body.gender === 'MALE' || req.body.gender === 'FEMALE')
          ? (child.gender || req.body.gender) : null;
        const gAddress = child.address || req.body.address || null;
        const gRtRw = child.rtRw || child.rt_rw || req.body.rt_rw || null;
        const gKelurahan = child.villageKelurahan || child.village_kelurahan || req.body.village_kelurahan || null;
        const gKecamatan = child.districtKecamatan || child.district_kecamatan || req.body.district_kecamatan || null;
        const gReligion = child.religion || req.body.religion || null;
        const gMarital = child.maritalStatus || child.marital_status || req.body.marital_status || null;
        const gOccupation = child.occupation || req.body.occupation || null;
        const gCitizenship = child.citizenship || req.body.citizenship || null;
        const gValidUntil = child.validUntil || child.valid_until || req.body.valid_until || null;
        const gKtpConf = child.ktpConfidence || child.ktp_ocr_confidence || req.body.ktp_ocr_confidence || null;
        const gKtpProv = child.ktpOcrProvider || child.ktp_ocr_provider || req.body.ktp_ocr_provider || null;

        if (stayingGuestId) {
          // Check that the guest actually exists
          const existingCheck = await client.query('SELECT id, has_valid_identity, identity_number, identity_path, phone, normalized_phone FROM guests WHERE id = $1', [stayingGuestId]);
          if ((existingCheck.rowCount ?? 0) === 0) {
            stayingGuestId = null;
          } else {
            const cleanNik = (child.identityNumber || '').trim();
            const normNik = cleanNik ? cleanNik.replace(/[^0-9A-Za-z]/g, '').toUpperCase() : null;
            const hasValidId = Boolean(child.ktpPath || child.identityNumber || child.hasValidIdentity || existingCheck.rows[0].has_valid_identity);
            const trimmedPhone = child.guestPhone ? String(child.guestPhone).trim() : '';
            const normPhone = trimmedPhone ? normalizeDigitsOnly(trimmedPhone) : null;
            await client.query(
              `UPDATE guests
               SET identity_path = COALESCE($1::TEXT, identity_path),
                   identity_number = COALESCE(NULLIF($2, '')::VARCHAR, identity_number),
                   normalized_identity_number = COALESCE(NULLIF($3, '')::VARCHAR, normalized_identity_number),
                   has_valid_identity = $4::BOOLEAN,
                   birth_place = COALESCE(NULLIF($5, '')::VARCHAR, birth_place),
                   birth_date = COALESCE(NULLIF($6, '')::DATE, birth_date),
                   gender = COALESCE($7::VARCHAR, gender),
                   address = COALESCE(NULLIF($8, '')::TEXT, address),
                   rt_rw = COALESCE(NULLIF($9, '')::VARCHAR, rt_rw),
                   village_kelurahan = COALESCE(NULLIF($10, '')::VARCHAR, village_kelurahan),
                   district_kecamatan = COALESCE(NULLIF($11, '')::VARCHAR, district_kecamatan),
                   religion = COALESCE(NULLIF($12, '')::VARCHAR, religion),
                   marital_status = COALESCE(NULLIF($13, '')::VARCHAR, marital_status),
                   occupation = COALESCE(NULLIF($14, '')::VARCHAR, occupation),
                   citizenship = COALESCE(NULLIF($15, '')::VARCHAR, citizenship),
                   valid_until = COALESCE(NULLIF($16, '')::VARCHAR, valid_until),
                   ktp_ocr_confidence = COALESCE($17::NUMERIC, ktp_ocr_confidence),
                   ktp_ocr_provider = COALESCE(NULLIF($18, '')::VARCHAR, ktp_ocr_provider),
                   ktp_extracted_at = CASE WHEN $1::TEXT IS NOT NULL OR $2::VARCHAR IS NOT NULL THEN NOW() ELSE ktp_extracted_at END,
                   phone = CASE
                     WHEN $20::VARCHAR IS NOT NULL AND TRIM($20::VARCHAR) <> '' THEN $20::VARCHAR
                     ELSE phone
                   END,
                   normalized_phone = CASE
                     WHEN $21::VARCHAR IS NOT NULL AND TRIM($21::VARCHAR) <> '' THEN $21::VARCHAR
                     ELSE normalized_phone
                   END,
                   updated_at = NOW()
               WHERE id = $19::INT`,
              [
                child.ktpPath || null, cleanNik || null, normNik || null, hasValidId,
                bPlace, bDate, gGender, gAddress, gRtRw, gKelurahan, gKecamatan,
                gReligion, gMarital, gOccupation, gCitizenship, gValidUntil,
                gKtpConf, gKtpProv, stayingGuestId,
                trimmedPhone || null, normPhone || null
              ]
            );
          }
        }

        if (!stayingGuestId && child.guestPhone) {
          const trimmedPhone = String(child.guestPhone).trim();
          const normPhone = trimmedPhone ? normalizeDigitsOnly(trimmedPhone) : null;
          const existingGuestRes = await client.query(
            `SELECT id, has_valid_identity, identity_number, identity_path, phone, normalized_phone FROM guests WHERE phone = $1 OR (normalized_phone IS NOT NULL AND normalized_phone = $2) LIMIT 1`,
            [trimmedPhone, normPhone || null]
          );
          if (existingGuestRes.rowCount && existingGuestRes.rowCount > 0) {
            stayingGuestId = existingGuestRes.rows[0].id;
            const cleanNik = (child.identityNumber || '').trim();
            const normNik = cleanNik ? cleanNik.replace(/[^0-9A-Za-z]/g, '').toUpperCase() : null;
            const hasValidId = Boolean(child.ktpPath || child.identityNumber || child.hasValidIdentity || existingGuestRes.rows[0].has_valid_identity);
            await client.query(
              `UPDATE guests
               SET identity_path = COALESCE($1::TEXT, identity_path),
                   identity_number = COALESCE(NULLIF($2, '')::VARCHAR, identity_number),
                   normalized_identity_number = COALESCE(NULLIF($3, '')::VARCHAR, normalized_identity_number),
                   has_valid_identity = $4::BOOLEAN,
                   birth_place = COALESCE(NULLIF($5, '')::VARCHAR, birth_place),
                   birth_date = COALESCE(NULLIF($6, '')::DATE, birth_date),
                   gender = COALESCE($7::VARCHAR, gender),
                   address = COALESCE(NULLIF($8, '')::TEXT, address),
                   rt_rw = COALESCE(NULLIF($9, '')::VARCHAR, rt_rw),
                   village_kelurahan = COALESCE(NULLIF($10, '')::VARCHAR, village_kelurahan),
                   district_kecamatan = COALESCE(NULLIF($11, '')::VARCHAR, district_kecamatan),
                   religion = COALESCE(NULLIF($12, '')::VARCHAR, religion),
                   marital_status = COALESCE(NULLIF($13, '')::VARCHAR, marital_status),
                   occupation = COALESCE(NULLIF($14, '')::VARCHAR, occupation),
                   citizenship = COALESCE(NULLIF($15, '')::VARCHAR, citizenship),
                   valid_until = COALESCE(NULLIF($16, '')::VARCHAR, valid_until),
                   ktp_ocr_confidence = COALESCE($17::NUMERIC, ktp_ocr_confidence),
                   ktp_ocr_provider = COALESCE(NULLIF($18, '')::VARCHAR, ktp_ocr_provider),
                   ktp_extracted_at = CASE WHEN $1::TEXT IS NOT NULL OR $2::VARCHAR IS NOT NULL THEN NOW() ELSE ktp_extracted_at END,
                   phone = CASE
                     WHEN $20::VARCHAR IS NOT NULL AND TRIM($20::VARCHAR) <> '' THEN $20::VARCHAR
                     ELSE phone
                   END,
                   normalized_phone = CASE
                     WHEN $21::VARCHAR IS NOT NULL AND TRIM($21::VARCHAR) <> '' THEN $21::VARCHAR
                     ELSE normalized_phone
                   END,
                   updated_at = NOW()
               WHERE id = $19::INT`,
              [
                child.ktpPath || null, cleanNik || null, normNik || null, hasValidId,
                bPlace, bDate, gGender, gAddress, gRtRw, gKelurahan, gKecamatan,
                gReligion, gMarital, gOccupation, gCitizenship, gValidUntil,
                gKtpConf, gKtpProv, stayingGuestId,
                trimmedPhone || null, normPhone || null
              ]
            );
          }
        }

        if (!stayingGuestId) {
          const trimmedPhone = child.guestPhone ? String(child.guestPhone).trim() : null;
          const normPhone = trimmedPhone ? normalizeDigitsOnly(trimmedPhone) : null;
          const cleanNik = child.identityNumber ? child.identityNumber.trim() : null;
          const normNik = cleanNik ? cleanNik.replace(/[^0-9A-Za-z]/g, '').toUpperCase() : null;
          const normName = (child.guestName || '').toLowerCase().trim();
          const hasValidId = Boolean(child.ktpPath || child.identityNumber || child.hasValidIdentity);
          const newGuestRes = await client.query(
            `INSERT INTO guests (
               full_name, normalized_name, phone, normalized_phone, identity_type, identity_number,
               normalized_identity_number, identity_path, has_valid_identity, guest_segment, created_property_id,
               birth_place, birth_date, gender, address, rt_rw, village_kelurahan, district_kecamatan,
               religion, marital_status, occupation, citizenship, valid_until, ktp_ocr_confidence, ktp_ocr_provider,
               ktp_extracted_at, created_at, updated_at
             ) VALUES (
               $1::VARCHAR, $2::VARCHAR, $3::VARCHAR, $4::VARCHAR, 'KTP', $5::VARCHAR,
               $6::VARCHAR, $7::TEXT, $8::BOOLEAN, $9::VARCHAR, $10::INT,
               $11::VARCHAR, NULLIF($12, '')::DATE, $13::VARCHAR, $14::TEXT, $15::VARCHAR, $16::VARCHAR, $17::VARCHAR,
               $18::VARCHAR, $19::VARCHAR, $20::VARCHAR, $21::VARCHAR, $22::VARCHAR, $23::NUMERIC, $24::VARCHAR,
               CASE WHEN $7::TEXT IS NOT NULL OR $5::VARCHAR IS NOT NULL THEN NOW() ELSE NULL END, NOW(), NOW()
             )
             RETURNING id`,
            [
              child.guestName,
              normName,
              trimmedPhone || null,
              normPhone,
              cleanNik,
              normNik,
              child.ktpPath || null,
              hasValidId,
              guestSegmentVal,
              bookingPropertyId,
              bPlace,
              bDate,
              gGender,
              gAddress,
              gRtRw,
              gKelurahan,
              gKecamatan,
              gReligion,
              gMarital,
              gOccupation,
              gCitizenship,
              gValidUntil,
              gKtpConf,
              gKtpProv
            ]
          );
          stayingGuestId = newGuestRes.rows[0].id;
          newlyCreatedGuestIds.push(Number(stayingGuestId));
          const guestCode = `GST-${String(stayingGuestId).padStart(5, '0')}`;
          await client.query(`UPDATE guests SET guest_code = $1 WHERE id = $2`, [guestCode, stayingGuestId]);
        }

        if (stayingGuestId) {
          await client.query(
            `INSERT INTO reservation_guests (
               reservation_id, guest_id, role, relationship, is_staying, identity_verified, relation_source
             ) VALUES ($1, $2, 'PRIMARY_GUEST', 'SELF', TRUE, $3, 'CANONICAL_BOOKING')
             ON CONFLICT (reservation_id) WHERE role = 'PRIMARY_GUEST' DO UPDATE
             SET guest_id = EXCLUDED.guest_id, identity_verified = EXCLUDED.identity_verified, updated_at = NOW()`,
            [
              inserted.reservation.id,
              stayingGuestId,
              Boolean(child.ktpPath || child.identityNumber || child.hasValidIdentity)
            ]
          );
        }

        const bName = child.bookerName || bookerName;
        const bPhone = child.bookerPhone || bookerPhone;
        if (bName && bName.trim().toLowerCase() !== child.guestName.trim().toLowerCase()) {
          let bookerGuestId: number | null = null;
          if (bPhone) {
            const normBPhone = normalizeDigitsOnly(bPhone);
            const existingBookerRes = await client.query(
              `SELECT id FROM guests WHERE phone = $1 OR (normalized_phone IS NOT NULL AND normalized_phone = $2) LIMIT 1`,
              [bPhone, normBPhone || null]
            );
            if (existingBookerRes.rowCount && existingBookerRes.rowCount > 0) {
              bookerGuestId = existingBookerRes.rows[0].id;
            }
          }
          if (!bookerGuestId) {
            const normBPhone = bPhone ? normalizeDigitsOnly(bPhone) : null;
            const normBName = (bName || '').toLowerCase().trim();
            const newBookerRes = await client.query(
              `INSERT INTO guests (
                 full_name, normalized_name, phone, normalized_phone, created_property_id, created_at, updated_at
               ) VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
               RETURNING id`,
              [bName, normBName, bPhone || null, normBPhone, bookingPropertyId]
            );
            bookerGuestId = newBookerRes.rows[0].id;
            newlyCreatedGuestIds.push(Number(bookerGuestId));
            const guestCode = `GST-${String(bookerGuestId).padStart(5, '0')}`;
            await client.query(`UPDATE guests SET guest_code = $1 WHERE id = $2`, [guestCode, bookerGuestId]);
          }
          if (bookerGuestId) {
            await client.query(
              `INSERT INTO reservation_guests (
                 reservation_id, guest_id, role, relationship, is_staying, identity_verified, relation_source
               ) VALUES ($1, $2, 'BOOKER', 'BOOKER', FALSE, FALSE, 'CANONICAL_BOOKING')
               ON CONFLICT DO NOTHING`,
              [inserted.reservation.id, bookerGuestId]
            ).catch(() => {});
          }
        }
      } catch (crmErr) {
        console.warn('[createCanonicalBooking] Note: CRM guest auto-link fallback', crmErr);
      }

      try {
        let quote: PriceQuoteResult | null = child.canonicalQuote || null;
        if (child.isManualOverride && quote) {
          quote = applyManualOverrideToQuote(
            quote,
            Number(child.roomGross ?? child.subtotalAmount ?? child.totalPrice ?? 0),
            Number(child.totalPrice ?? 0),
            child.taxAmount || 0,
            child.serviceAmount || 0
          );
        }
        if (!quote) {
          if (!child.isManualOverride) {
            throw createHttpError(
              400,
              'Tarif kamar tidak dapat dihitung. Periksa tipe kamar dan rate plan, lalu coba lagi.',
              CANONICAL_PRICE_QUOTE_FAILED
            );
          }
        } else {
          await createReservationRateSnapshots(client, inserted.reservation.id, bookingPropertyId, quote, {
            isManualOverride: child.isManualOverride,
            manualOverrideReason: child.manualOverrideReason
          });
          const netTotal = commercialNetTotal(child.discountBase, child.discountAmount);
          await client.query(
            `UPDATE reservations SET
              subtotal_amount = $1,
              tax_amount = $2,
              service_amount = $3,
              total_price = $4,
              remaining_balance = GREATEST(0, $4 - COALESCE(amount_paid, 0) - COALESCE(applied_deposit, 0)),
              is_manual_override = $5,
              manual_override_reason = $6
             WHERE id = $7`,
            [
              child.roomGross,
              child.taxAmount || 0,
              child.serviceAmount || 0,
              netTotal,
              Boolean(child.isManualOverride),
              child.manualOverrideReason || null,
              inserted.reservation.id
            ]
          );
        }
      } catch (quoteErr: any) {
        if (quoteErr?.code === CANONICAL_PRICE_QUOTE_FAILED) {
          throw quoteErr;
        }
        if (!child.isManualOverride) {
          throw quoteErr;
        }
        console.warn('[createCanonicalBooking] Note: price quote snapshot fallback', quoteErr);
      }

      insertedChildren.push({
        ...inserted.reservation,
        guest_id: stayingGuestId || null,
        bid: String(bookingRecord.bid),
        booking_id: Number(bookingRecord.id),
        stay_sequence: child.index + 1
      });

      if (Array.isArray(child.breakfastItems) && child.breakfastItems.length > 0) {
        await client.query(
          `UPDATE reservations SET breakfast_items_json = $1::jsonb WHERE id = $2`,
          [JSON.stringify(child.breakfastItems), inserted.reservation.id]
        );
        insertedChildren[insertedChildren.length - 1].breakfast_items_json = child.breakfastItems;
      }
      if (child.breakfastPackageMeta) {
        await client.query(
          `UPDATE reservations SET breakfast_package_meta = $1::jsonb WHERE id = $2`,
          [JSON.stringify(child.breakfastPackageMeta), inserted.reservation.id]
        );
        insertedChildren[insertedChildren.length - 1].breakfast_package_meta = child.breakfastPackageMeta;
        if (
          Number(child.breakfastPackageMeta.extra_adults || 0) > 0 ||
          Number(child.breakfastPackageMeta.extra_children || 0) > 0
        ) {
          await syncReservationExtraBreakfastFolio(
            client,
            inserted.reservation.id,
            bookingPropertyId,
            child.breakfastPackageMeta,
            bookingActor
          );
        }
      }
    }

    // ── Unit 3B Step 3: DP receipt — explicit ADVANCE_PAYMENT only ──────────
    let dpReceiptResult: any = null;
    let dpPlan: ReturnType<typeof buildDpReceiptPlan> | null = null;
    if (bookingPaymentExplicit && paymentIntent.mode === 'ADVANCE_PAYMENT') {
      dpPlan = buildDpReceiptPlan(
        {
          intent: paymentIntent,
          propertyId: bookingPropertyId,
          bookingId: Number(bookingRecord.id),
          rules: rulesMap,
          channelType,
          paymentResponsibility,
          paymentMethod: paymentIntent.paymentMethod,
          evidencePath: paymentIntent.evidencePath,
          childOrdinaryTotal: rawChildOrdinaryTotal,
          file: null, // raw req.file not passed; preValidatedEvidence carries the accepted DTO
          validateEvidenceUpload, // required by type; skipped when preValidatedEvidence is set
          actor: {
            userId: req?.user?.id != null ? String(req.user.id) : '',
            name: String(req?.user?.full_name || req?.user?.username || req?.user?.name || 'PMS'),
            role: req?.user?.role != null ? String(req.user.role) : ''
          },
          headerKey: idempotencyHeaderKey,
          bodyKey: bookingPayload.request_key,
          childCount: rawReservationPayloads.length,
          preValidatedEvidence: dpReceiptEvidence
        },
        bookingRequestKey,
        insertedChildren as any
      );
      dpReceiptResult = await callDpReceiptInBookingTransaction(
        client,
        dpPlan,
        {
          receiveDepositInTransaction,
          propertyId: bookingPropertyId,
          savedEvidenceKeys
        }
      );
    }

    // ── 1B3C: Multi-room booking-level payment → single BOOKING_GROUP parent ──
    let groupPaymentResult: Awaited<ReturnType<typeof createBookingGroupPaymentWithAllocations>> | null = null;
    if (useGroupPayment) {
      // Collect inserted reservation IDs in deterministic stay order.
      const insertedReservationIds = insertedChildren
        .slice()
        .sort((a, b) => Number(a.stay_sequence || 0) - Number(b.stay_sequence || 0))
        .map((r) => Number(r.id));

      groupPaymentResult = await createBookingGroupPaymentWithAllocations(client, {
        propertyId: Number(bookingRecord.property_id),
        bookingId: Number(bookingRecord.id),
        amount: Number(bookingLevelCash),
        paymentMethod: bookingPaymentMethod || 'CASH',
        referenceCode: `QB-PAY-${bookingRecord.id}-${correlationId || Date.now()}`,
        createdBy: bookingActor,
        description: 'Pembayaran awal group booking',
        reservationIds: insertedReservationIds
      });

      // Single evidence row anchored to the group parent payment, attached to
      // the first positive-allocation reservation (deterministic anchor).
      const firstPositiveAllocation = groupPaymentResult.allocations.find(
        (a) => Number(a.allocatedAmount) > 0
      );
      const evidencePath = bookingPaymentEvidencePath;
      if (evidencePath && firstPositiveAllocation) {
        await client.query(
          `INSERT INTO payment_evidences (
             property_id, reservation_id, payment_transaction_id, evidence_type, storage_key, original_filename,
             mime_type, file_size_bytes, note, is_active, uploaded_by_name_snapshot, created_at, updated_at
           ) VALUES ($1, $2, $3, 'RECEIPT', $4, $5, 'image/jpeg', 0, 'Bukti bayar saat reservasi', TRUE, 'Front Office', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [
            bookingPropertyId,
            firstPositiveAllocation.reservationId,
            groupPaymentResult.parentPayment.id,
            evidencePath,
            path.basename(evidencePath)
          ]
        );
      } else if (req.file && firstPositiveAllocation) {
        const fileBuffer = req.file.buffer;
        const validation = validateEvidenceUpload({
          mimetype: req.file.mimetype,
          size: req.file.size,
          originalname: req.file.originalname,
          buffer: fileBuffer
        });
        if (!validation.valid) {
          throw createHttpError(400, validation.error || 'File bukti pembayaran tidak valid', validation.code || 'EVIDENCE_INVALID');
        }
        const savedEvidence = await saveEvidenceFile(bookingPropertyId, {
          mimetype: req.file.mimetype,
          size: req.file.size,
          originalname: req.file.originalname || '',
          buffer: fileBuffer
        });
        savedEvidenceKeys.push(savedEvidence.storageKey);
        await client.query(
          `INSERT INTO payment_evidences (
             property_id, reservation_id, payment_transaction_id, evidence_type, storage_key, original_filename,
             mime_type, file_size_bytes, note, is_active, uploaded_by_name_snapshot, created_at, updated_at
           ) VALUES ($1, $2, $3, 'RECEIPT', $4, $5, $6, $7, 'Bukti bayar saat reservasi', TRUE, $8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [
            bookingPropertyId,
            firstPositiveAllocation.reservationId,
            groupPaymentResult.parentPayment.id,
            savedEvidence.storageKey,
            req.file.originalname || 'payment_evidence',
            req.file.mimetype,
            savedEvidence.fileSizeBytes,
            bookingActor
          ]
        );
      }
    }

    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        'PMS',
        'CREATE',
        'BOOKING',
        Number(bookingRecord.id),
        JSON.stringify({
          booking_id: Number(bookingRecord.id),
          bid: String(bookingRecord.bid),
          property_id: bookingPropertyId,
          booking_source: bookingSource,
          channel,
          booking_status: 'ACTIVE',
          reservation_count: insertedChildren.length,
          correlation_id: correlationId,
          actor: bookingActor,
          gross_booking_total: bookingGlobalDiscount ? bookingGlobalDiscount.gross : null,
          global_discount_type: bookingGlobalDiscount ? bookingGlobalDiscount.discountType : null,
          global_discount_value: bookingGlobalDiscount ? bookingGlobalDiscount.discountValue : null,
          global_discount_amount: bookingGlobalDiscount ? bookingGlobalDiscount.discount : null,
          global_discount_reason: bookingGlobalDiscount ? bookingGlobalDiscount.reason : null,
          net_booking_total: bookingGlobalDiscount ? bookingGlobalDiscount.net : null,
          child_allocation: bookingGlobalDiscount
            ? normalizedChildren.map((childRow: any) => ({
                stay_sequence: Number(childRow.index) + 1,
                room_id: Number(childRow.roomId),
                child_gross: Number(childRow.discountBase || 0),
                allocated_discount: Number(childRow.discountAmount || 0),
                child_net: Math.max(0, Number(childRow.discountBase || 0) - Number(childRow.discountAmount || 0))
              }))
            : null
        }),
        correlationId,
        bookingPropertyId
      ]
    );

    for (let reservationIndex = 0; reservationIndex < insertedChildren.length; reservationIndex += 1) {
      const reservation = insertedChildren[reservationIndex];
      const billedChild = normalizedChildren[reservationIndex];
      await client.query(
        `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          'PMS',
          'CREATE',
          'RESERVATION',
          Number(reservation.id),
          JSON.stringify({
            booking_id: Number(bookingRecord.id),
            bid: String(bookingRecord.bid),
            reservation_id: Number(reservation.id),
            stay_sequence: Number(reservation.stay_sequence),
            room_id: Number(reservation.room_id),
            check_in: hotelDateKey(reservation.check_in),
            check_out: hotelDateKey(reservation.check_out),
            status: reservation.status,
            correlation_id: correlationId,
            actor: req?.user?.username || req?.user?.name || 'PMS',
            room_gross: Number(billedChild?.roomGross ?? reservation.subtotal_amount ?? 0),
            discount_base: Number(billedChild?.discountBase ?? 0),
            discount_type: billedChild?.discountType || null,
            discount_value: billedChild?.discountValue ?? null,
            discount_amount: Number(reservation.discount_amount || 0),
            discount_reason: reservation.discount_reason || billedChild?.discountReason || null,
            net_amount: Number(reservation.total_price || 0)
          }),
          correlationId,
          bookingPropertyId
        ]
      );
    }

    // ── C: explicit finalize before COMMIT; legacy materializes after ─────────
    const explicitCtx = options.explicitContext;
    if (explicitCtx) {
      const canonicalResult: CanonicalBookingResult = {
        booking: {
          id: Number(bookingRecord.id),
          bid: String(bookingRecord.bid),
          property_id: bookingPropertyId,
          guest_name_snapshot: guestName,
          guest_phone_snapshot: guestPhone,
          booker_name: bookerName,
          booker_phone: bookerPhone,
          booking_channel: bookingChannel,
          booking_source: bookingSource,
          ota_source_id: otaSourceId,
          referral: referral,
          channel,
          currency_code: currencyCode,
          booking_status: 'ACTIVE',
          legacy_booking_number: bookingLegacyNumber,
          guest_id: newlyCreatedGuestIds[0] || null,
          created_guest_ids: newlyCreatedGuestIds,
          correlation_id: correlationId,
          ...(groupPaymentResult ? { payment_id: groupPaymentResult.parentPayment.id } : {})
        },
        reservations: insertedChildren.map(withReservationHotelDates),
        created_guest_ids: newlyCreatedGuestIds,
        correlationId,
        bookingLegacyNumber,
        ...(dpReceiptResult && dpPlan ? (() => {
          const dpMeta = buildDpResultMetadata(paymentIntent, dpReceiptResult, dpPlan);
          return dpMeta ? { dp_metadata: dpMeta } : {};
        })() : {})
      };
      const snapshot = await finalizeBookingCreateEndpoint(client, explicitCtx, canonicalResult);
      commitAttempted = true;
      await client.query('COMMIT');
      committed = true;
      return { kind: 'fresh', result: canonicalResult, response: snapshot };
    }

    // Legacy: COMMIT then materialize
    commitAttempted = true;
    await client.query('COMMIT');
    committed = true;

    return {
      booking: {
        id: Number(bookingRecord.id),
        bid: String(bookingRecord.bid),
        property_id: bookingPropertyId,
        guest_name_snapshot: guestName,
        guest_phone_snapshot: guestPhone,
        booker_name: bookerName,
        booker_phone: bookerPhone,
        booking_channel: bookingChannel,
        booking_source: bookingSource,
        ota_source_id: otaSourceId,
        referral: referral,
        channel,
        booking_status: 'ACTIVE',
        currency_code: currencyCode,
        legacy_booking_number: bookingLegacyNumber,
        guest_id: newlyCreatedGuestIds[0] || null,
        created_guest_ids: newlyCreatedGuestIds,
        correlation_id: correlationId,
        ...(groupPaymentResult ? { payment_id: groupPaymentResult.parentPayment.id } : {})
      },
      reservations: insertedChildren.map(withReservationHotelDates),
      created_guest_ids: newlyCreatedGuestIds,
      correlationId,
      bookingLegacyNumber,
      ...(dpReceiptResult && dpPlan ? (() => {
        const dpMeta = buildDpResultMetadata(paymentIntent, dpReceiptResult, dpPlan);
        return dpMeta ? { dp_metadata: dpMeta } : {};
      })() : {})
    };
  } catch (err: any) {
    try { require('fs').writeFileSync('debug_create_error.txt', JSON.stringify({ message: err?.message, code: err?.code, detail: err?.detail, stack: err?.stack?.split('\n').slice(0, 8) }, null, 2)); } catch(_e) {}
    if (committed) {
      throw err;
    }
    // A rejected COMMIT can mean that only its acknowledgement was lost.
    // Retain evidence and discard the connection until the outcome is reconciled.
    if (commitAttempted) {
      discardClient = true;
      console.error('[createCanonicalBooking] COMMIT failed or unconfirmed; evidence retained for reconciliation:', {
        propertyId: bookingPropertyId, correlationId, evidenceKeys: savedEvidenceKeys,
        error: err?.message || err
      });
      throw err;
    }
    let rolledBack = false;
    try {
      await client.query('ROLLBACK');
      rolledBack = true;
    } catch (rollbackErr: any) {
      discardClient = true;
      console.error('[createCanonicalBooking] ROLLBACK failed; evidence retained for reconciliation:', {
        propertyId: bookingPropertyId, correlationId, evidenceKeys: savedEvidenceKeys,
        error: rollbackErr?.message || rollbackErr
      });
    }
    if (rolledBack) {
      for (const key of savedEvidenceKeys) {
        try {
          await deleteEvidenceFile(key);
        } catch (cleanupErr: any) {
          console.error(`[evidence cleanup] Failed to delete orphan file ${key}:`, cleanupErr?.message || cleanupErr);
        }
      }
    }
    throw err;
  } finally {
    client.release(discardClient);
  }
}

async function createReservationRecord(req: any, payload: any) {
  const {
    room_id,
    guest_name,
    guest_phone,
    guest_segment,
    booking_type,
    bookingType,
    source,
    check_in,
    check_out,
    total_price,
    subtotal_amount,
    discount_amount,
    discount_percent,
    amount_paid,
    payment_status,
    qty,
    ktp_path,
    bukti_bayar_path
  } = payload;

  const roomRow = await pool.query(
    `SELECT r.id AS room_id, p.id AS property_id
     FROM rooms r
     JOIN properties p ON p.id = r.property_id
     WHERE r.id = $1`,
    [Number(room_id)]
  );
  if (!hasRows(roomRow)) {
    throw createHttpError(409, 'Invalid room_id');
  }

  const bookingSource = normalizeBookingSourceValue(booking_type ?? bookingType ?? source ?? 'walkin');
  const canonicalResult = await createCanonicalBooking(
    req,
    {
      property_id: roomRow.rows[0].property_id,
      guest_name,
      guest_phone,
      guest_segment,
      booking_source: bookingSource,
      channel: null,
      currency_code: 'IDR'
    },
    [
      {
        room_id,
        check_in,
        check_out,
        subtotal_amount,
        total_price,
        discount_amount,
        discount_percent,
        amount_paid,
        payment_status,
        booking_type: bookingSource,
        qty,
        ktp_path,
        bukti_bayar_path,
        guest_name,
        guest_phone,
        guest_segment
      }
    ],
    { requirePropertyId: true }
  );

  const reservationResponse = canonicalResult.reservations[0];
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

  return {
    status: 'SUCCESS',
    data: reservationResponse,
    lock_expires_at: expiresAt.toISOString(),
    canonical: canonicalResult,
    property_id: Number(roomRow.rows[0].property_id)
  };
}

// Authoritative property-scoped reservation listing
app.get('/api/reservations', async (req, res) => {
  try {
    const propertyId = assertPropertyId(req.query);
    await assertPropertyScope(req, propertyId);
    await assertPropertyExists(pool, propertyId);

    const conditions: string[] = ['b.property_id = $1'];
    const params: any[] = [propertyId];
    let paramIndex = 2;

    // Date range filter: stay-overlap [check_in, check_out)
    const startDateRaw = req.query.start_date || req.query.start;
    const endDateRaw = req.query.end_date || req.query.end;
    const dateRaw = req.query.date;

    if (startDateRaw && endDateRaw) {
      const startDate = normalizeHotelDate(startDateRaw);
      const endDate = normalizeHotelDate(endDateRaw);
      if (!startDate || !endDate || startDate >= endDate) {
        return res.status(400).json({
          status: 'ERROR',
          code: 'VALIDATION_ERROR',
          message: 'invalid hotel date range: start_date must be before end_date'
        });
      }
      // Stay overlap query: r.check_in < end_date AND r.check_out > start_date
      conditions.push(`r.check_in::date < $${paramIndex}::date AND r.check_out::date > $${paramIndex + 1}::date`);
      params.push(endDate, startDate);
      paramIndex += 2;
    } else if (startDateRaw) {
      const startDate = normalizeHotelDate(startDateRaw);
      if (!startDate) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid start_date format' });
      }
      conditions.push(`r.check_out::date > $${paramIndex}::date`);
      params.push(startDate);
      paramIndex++;
    } else if (endDateRaw) {
      const endDate = normalizeHotelDate(endDateRaw);
      if (!endDate) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid end_date format' });
      }
      conditions.push(`r.check_in::date < $${paramIndex}::date`);
      params.push(endDate);
      paramIndex++;
    } else if (dateRaw) {
      const date = normalizeHotelDate(dateRaw);
      if (!date) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid date format' });
      }
      // Single date occupied: r.check_in <= date AND r.check_out > date
      conditions.push(`r.check_in::date <= $${paramIndex}::date AND r.check_out::date > $${paramIndex}::date`);
      params.push(date);
      paramIndex++;
    }

    // Status filter
    if (req.query.status) {
      const statusParam = String(req.query.status).trim().toUpperCase();
      conditions.push(`UPPER(r.status) = $${paramIndex}`);
      params.push(statusParam);
      paramIndex++;
    }

    // Stay status filter (opsional — untuk filter tamu menginap)
    if (req.query.stay_status) {
      const stayStatusParam = String(req.query.stay_status).trim().toUpperCase();
      conditions.push(`UPPER(r.stay_status) = $${paramIndex}`);
      params.push(stayStatusParam);
      paramIndex++;
    }

    // Search filter
    if (req.query.search) {
      const searchPattern = `%${String(req.query.search).trim()}%`;
      conditions.push(`(
        r.guest_name ILIKE $${paramIndex} OR
        r.guest_phone ILIKE $${paramIndex} OR
        b.bid ILIKE $${paramIndex} OR
        ro.room_number ILIKE $${paramIndex} OR
        r.id::text ILIKE $${paramIndex}
      )`);
      params.push(searchPattern);
      paramIndex++;
    }

    const whereClause = conditions.join(' AND ');

    const result = await pool.query(`
      SELECT
        r.id AS reservation_id,
        r.id,
        r.booking_id,
        b.bid,
        r.guest_name,
        r.guest_phone,
        r.guest_segment,
        COALESCE(r.booker_name, b.booker_name) AS booker_name,
        COALESCE(r.booker_phone, b.booker_phone) AS booker_phone,
        r.ota_source_id,
        ota.name AS ota_source_name,
        r.referral,
        r.ktp_path,
        r.bukti_bayar_path,
        r.discount_amount,
        r.discount_percent,
        r.discount_reason,
        r.is_manual_override,
        r.manual_override_reason,
        r.room_id,
        ro.room_number,
        ro.floor,
        COALESCE(ro.room_type_id, r.booked_room_type_id_snapshot) AS room_type_id,
        COALESCE(rt_current.name, rt.name, ro.name, 'Standard Room') AS room_type,
        COALESCE(rt_current.name, rt.name, ro.name, 'Standard Room') AS room_type_name,
        COALESCE(rt_current.code, rt.code) AS room_type_code,
        r.booked_room_type_id_snapshot AS booked_room_type_id_snapshot,
        r.booked_room_type_name_snapshot AS booked_room_type_name_snapshot,
        r.booked_room_type_code_snapshot AS booked_room_type_code_snapshot,
        r.check_in,
        r.check_out,
        r.status,
        r.status AS reservation_status,
        COALESCE(b.booking_source, 'WALKIN') AS booking_source,
        COALESCE(b.channel, 'FRONT_DESK') AS channel,
        r.total_price,
        r.amount_paid,
        r.remaining_balance,
        r.payment_status,
        r.stay_sequence,
        r.stay_status
      FROM reservations r
      JOIN bookings b ON b.id = r.booking_id
      LEFT JOIN rooms ro ON ro.id = r.room_id
      LEFT JOIN room_types rt_current ON rt_current.id = ro.room_type_id
      LEFT JOIN room_types rt ON rt.id = r.booked_room_type_id_snapshot
      LEFT JOIN ota_sources ota ON ota.id = r.ota_source_id
      WHERE ${whereClause}
      ORDER BY r.check_in DESC, r.id DESC
    `, params);

    const formattedRows = result.rows.map((row: any) => ({
      ...row,
      check_in: hotelDateKey(row.check_in),
      check_out: hotelDateKey(row.check_out),
      total_price: Number(row.total_price || 0),
      amount_paid: Number(row.amount_paid || 0),
      applied_deposit: Number(row.applied_deposit || 0),
      remaining_balance: Number(row.remaining_balance || 0),
    }));

    return res.json({
      status: 'SUCCESS',
      data: formattedRows
    });
  } catch (err: any) {
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ status: 'ERROR', code: err.code, message: err.message });
    }
    console.error('Error in GET /api/reservations:', err);
    return res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

// Guarantee queue must be registered BEFORE /api/reservations/:id to avoid
// the sub-path '/unresolved-guarantees' being captured as ':id' param.
app.use('/api', createUnresolvedGuaranteeRouter(pool));

app.get('/api/reservations/breakfast-catalog', async (req, res) => {
  try {
    const propertyId = Number(req.query.property_id || 1);
    const items = await getBreakfastCatalogItems(pool, propertyId);
    return res.json({ status: 'SUCCESS', data: items, items });
  } catch (err: any) {
    return res.status(500).json({ status: 'ERROR', message: err.message || 'Gagal memuat katalog menu sarapan' });
  }
});

app.patch('/api/reservations/breakfast-catalog/:productId/toggle', async (req, res) => {
  try {
    const productId = Number(req.params.productId);
    const propertyId = Number(req.body?.property_id || req.query?.property_id || 1);
    const updated = await updateBreakfastCatalogOption(pool, propertyId, productId, {
      is_breakfast_package_option: req.body?.is_breakfast_package_option,
      breakfast_option_role: req.body?.breakfast_option_role,
    });
    return res.json({ status: 'SUCCESS', data: updated });
  } catch (err: any) {
    return res.status(500).json({ status: 'ERROR', message: err.message || 'Gagal mengubah status opsi sarapan' });
  }
});

app.put('/api/reservations/:id/breakfast-selection', async (req, res) => {
  try {
    const reservationId = Number(req.params.id);
    const propertyId = Number(req.body?.property_id || req.query?.property_id || 1);
    const actor = resolveAuditActorName(req) || 'FO';
    const result = await saveReservationBreakfastSelection(
      pool,
      reservationId,
      propertyId,
      req.body?.breakfast_items,
      actor,
      req.body?.breakfast_package_meta
    );
    return res.json({ status: 'SUCCESS', data: result });
  } catch (err: any) {
    const code = err?.statusCode || 500;
    return res.status(code).json({ status: 'ERROR', message: err.message || 'Gagal menyimpan pilihan sarapan' });
  }
});

app.get('/api/reservations/:id', async (req, res) => {
  const reservationId = Number(req.params.id);
  try {
    const propertyId = assertPropertyId(req.query);
    await assertPropertyExists(pool, propertyId);
    await assertReservationBelongsToProperty(pool, reservationId, propertyId);

    const result = await pool.query(`
      SELECT
        r.*,
        r.id as reservation_id,
        r.booking_number as legacy_booking_number,
        b.bid,
        b.id as booking_id_value,
        COALESCE(r.booker_name, b.booker_name) AS booker_name,
        COALESCE(r.booker_phone, b.booker_phone) AS booker_phone,
        b.booking_source,
        COALESCE(b.booking_channel, r.booking_channel) AS booking_channel,
        b.property_id AS booking_property_id,
        b.payment_responsibility,
        ota.name AS ota_source_name,
        r.rate_plan_id,
        r.rate_plan_code_snapshot,
        r.rate_plan_name_snapshot,
        r.special_requests,
        r.is_manual_override,
        b.global_discount_type,
        b.global_discount_value,
        b.global_discount_amount,
        b.global_discount_reason,
      ro.room_number,
      ro.floor,
      COALESCE(ro.room_type_id, r.booked_room_type_id_snapshot) AS room_type_id,
      COALESCE(rt_current.name, rt.name, ro.name, 'Standard Room') AS room_type,
      COALESCE(rt_current.name, rt.name, ro.name, 'Standard Room') AS room_type_name,
      COALESCE(rt_current.code, rt.code) AS room_type_code,
      r.booked_room_type_id_snapshot AS booked_room_type_id_snapshot,
      r.booked_room_type_name_snapshot AS booked_room_type_name_snapshot,
      r.booked_room_type_code_snapshot AS booked_room_type_code_snapshot
    FROM reservations r
    LEFT JOIN bookings b ON b.id = r.booking_id
    LEFT JOIN ota_sources ota ON ota.id = r.ota_source_id
    LEFT JOIN rooms ro ON ro.id = r.room_id
    LEFT JOIN room_types rt_current ON rt_current.id = ro.room_type_id
    LEFT JOIN room_types rt ON rt.id = r.booked_room_type_id_snapshot
    WHERE r.id = $1
    `, [reservationId]);
    if (!hasRows(result)) {
      return res.status(404).json({ status: 'ERROR', message: 'reservation not found' });
    }
    const row = result.rows[0];
    const data = withReservationHotelDates(row);

    // Bounded Parallel Stage 1 (max 3 lightweight queries): nightly_rates, readiness, checkout_inspection
    const [nightlyRes, readiness, chkRes] = await Promise.all([
      pool
        .query(
          `SELECT * FROM reservation_nightly_rates WHERE reservation_id = $1 ORDER BY stay_date ASC`,
          [reservationId]
        )
        .catch(() => ({ rows: [] as any[] })),
      row.room_id
        ? evaluateRoomReadiness(pool, Number(row.room_id), reservationId)
        : Promise.resolve(null as RoomReadinessInfo | null),
      pool.query(
        `SELECT id, task_number, status, inspection_result, issue_type, issue_note, estimated_charge,
                minibar_items_json, minibar_billing_status, minibar_billing_meta,
                requested_by_name_snapshot, requested_by_role_snapshot,
                cleaned_by_name, inspected_by_name, assigned_user_name_snapshot,
                created_at, started_at, completed_at
         FROM housekeeping_tasks
         WHERE reservation_id = $1 AND task_type = 'CHECKOUT_ROOM_CHECK'
         ORDER BY id DESC LIMIT 1`,
        [reservationId]
      ),
    ]);

    let rate_snapshot: any = null;
    if (nightlyRes.rows.length > 0) {
      rate_snapshot = {
        reservation_id: reservationId,
        nightly_rates: nightlyRes.rows
      };
    }

    let checkout_inspection: any = null;
    if (hasRows(chkRes)) {
      const task = chkRes.rows[0];
      let clearanceState = 'REQUESTED';
      if (task.status === 'IN_PROGRESS') clearanceState = 'INSPECTING';
      else if (task.status === 'DONE') {
        clearanceState = task.inspection_result === 'ISSUE_FOUND' ? 'ISSUE_FOUND' : 'CLEAR';
      }
      const rawInspector =
        task.cleaned_by_name ||
        task.inspected_by_name ||
        (task.assigned_user_name_snapshot &&
        !['HOUSEKEEPING STAFF', 'STAFF', 'SYSTEM'].includes(
          String(task.assigned_user_name_snapshot).trim().toUpperCase()
        )
          ? task.assigned_user_name_snapshot
          : null);
      checkout_inspection = {
        task_id: task.id,
        task_number: task.task_number || null,
        status: task.status,
        clearance_state: clearanceState,
        inspection_result: task.inspection_result,
        issue_type: task.issue_type,
        issue_note: task.issue_note,
        estimated_charge: task.estimated_charge !== null && task.estimated_charge !== undefined ? Number(task.estimated_charge) : null,
        minibar_items_json: Array.isArray(task.minibar_items_json) ? task.minibar_items_json : [],
        minibar_billing_status: task.minibar_billing_status || 'NONE',
        minibar_billing_meta: task.minibar_billing_meta || null,
        requested_by_name: task.requested_by_name_snapshot || 'Front Office',
        requested_by_role: task.requested_by_role_snapshot || 'Receptionist',
        inspected_by_name: rawInspector || null,
        created_at: task.created_at,
        started_at: task.started_at || null,
        completed_at: task.completed_at
      };
    }

    // Bounded Parallel Stage 2 (max 3 tasks): stayover_cleaning, requireCheckoutInspection, primary_guest
    const [stayRes, requireCheckoutInspection, pgRes] = await Promise.all([
      pool
        .query(
          `SELECT id, task_number, status, title, description, source_type,
                  requested_by_name_snapshot, requested_by_role_snapshot,
                  cleaned_by_name, assigned_user_name_snapshot,
                  complimentary_restock_meta,
                  created_at, started_at, completed_at, updated_at
           FROM housekeeping_tasks
           WHERE property_id = $1
             AND COALESCE(is_archived, FALSE) = FALSE
             AND task_type IN ('ROOM_CLEANING', 'STAYOVER_CLEANING', 'MAKEUP')
             AND (
               reservation_id = $2
               OR (
                 $3::int IS NOT NULL
                 AND room_id = $3::int
                 AND created_at >= COALESCE($4::timestamptz, NOW() - INTERVAL '1 day')
               )
             )
           ORDER BY id DESC
           LIMIT 1`,
          [propertyId, reservationId, row.room_id ? Number(row.room_id) : null, row.checked_in_at || row.check_in || null]
        )
        .catch(() => null),
      (async () => {
        try {
          const isHkEnabled = await isFeatureEnabled(pool, propertyId, 'housekeeping.enabled');
          const isCheckoutCheckFeature = isHkEnabled && (await isFeatureEnabled(pool, propertyId, 'housekeeping.checkout_inspection'));
          if (isCheckoutCheckFeature) {
            const hkSettings = await getPropertyHousekeepingSettings(pool, propertyId);
            return Boolean(hkSettings.require_checkout_room_check);
          }
        } catch (_e) {}
        return false;
      })(),
      pool
        .query(
          `SELECT rg.guest_id, g.full_name, g.identity_number, g.has_valid_identity, g.phone, g.identity_path, g.identity_storage_key, g.identity_type
           FROM reservation_guests rg
           JOIN guests g ON g.id = rg.guest_id
           WHERE rg.reservation_id = $1 AND rg.role = 'PRIMARY_GUEST'
           LIMIT 1`,
          [reservationId]
        )
        .catch(() => null),
    ]);

    let stayover_cleaning: any = null;
    if (stayRes && hasRows(stayRes)) {
      const st = stayRes.rows[0];
      const rawCleaner =
        st.cleaned_by_name ||
        (st.assigned_user_name_snapshot &&
        !['HOUSEKEEPING STAFF', 'STAFF', 'SYSTEM', 'SYSTEM (DIRTY EVENT)'].includes(
          String(st.assigned_user_name_snapshot).trim().toUpperCase()
        )
          ? st.assigned_user_name_snapshot
          : null);
      stayover_cleaning = {
        task_id: st.id,
        task_number: st.task_number || null,
        status: st.status,
        title: st.title,
        description: st.description || null,
        source_type: st.source_type || null,
        requested_by_name: st.requested_by_name_snapshot || 'Front Office',
        requested_by_role: st.requested_by_role_snapshot || 'Receptionist',
        cleaned_by_name: rawCleaner || null,
        complimentary_restock_meta: st.complimentary_restock_meta || null,
        created_at: st.created_at,
        started_at: st.started_at || null,
        completed_at: st.completed_at || null,
        updated_at: st.updated_at || null
      };
    }

    let primary_guest_data: any = null;
    if (pgRes && pgRes.rowCount && pgRes.rowCount > 0) {
      const pg = pgRes.rows[0];
      primary_guest_data = {
        primary_guest_id: Number(pg.guest_id),
        primary_guest_name: pg.full_name || null,
        primary_guest_phone: pg.phone || null,
        phone: pg.phone || null,
        primary_guest_identity_number: pg.identity_number || null,
        primary_guest_identity_type: pg.identity_type || 'KTP',
        primary_guest_identity_verified: Boolean(pg.has_valid_identity),
        primary_guest_identity_path: pg.identity_path || null,
        primary_guest_identity_storage_key: pg.identity_storage_key || null
      };
    }

    let sibling_reservations: any[] = [];
    if (row.booking_id) {
      try {
        const sibRes = await pool.query(
          `SELECT r.id, r.booking_id, r.room_id, rm.room_number,
                  COALESCE(rm.room_type_id, r.booked_room_type_id_snapshot) AS room_type_id,
                  r.rate_plan_id, r.guest_name,
                  r.check_in, r.check_out, r.status, r.stay_status, r.total_price,
                  r.amount_paid, r.applied_deposit, r.remaining_balance, r.payment_status,
                  COALESCE(rt.name, rm.name, r.booked_room_type_name_snapshot) as room_type_name
           FROM reservations r
           LEFT JOIN rooms rm ON rm.id = r.room_id
           LEFT JOIN room_types rt ON rt.id = COALESCE(rm.room_type_id, r.booked_room_type_id_snapshot)
           WHERE r.booking_id = $1
           ORDER BY r.stay_sequence ASC, r.id ASC`,
          [row.booking_id]
        );
        const activeSibIds = sibRes.rows
          .filter((sibRow: any) => String(sibRow.status || '').toUpperCase() !== 'CANCELLED')
          .map((sibRow: any) => Number(sibRow.id));
        const sibFinMap = activeSibIds.length > 0
          ? await calculateBatchReservationFinancialsMap(pool, activeSibIds, propertyId).catch(() => new Map())
          : new Map();
        const enrichedSibs = sibRes.rows.map((sibRow: any) => {
          const dto = withReservationHotelDates(sibRow);
          if (String(sibRow.status || '').toUpperCase() === 'CANCELLED') {
            return dto;
          }
          const sibFin = sibFinMap.get(Number(sibRow.id));
          if (sibFin && Number.isFinite(sibFin.total_price)) {
            dto.total_price = Number(sibFin.total_price).toFixed(2);
            dto.amount_paid = Number(sibFin.amount_paid).toFixed(2);
            dto.applied_deposit = Number(sibFin.applied_deposit).toFixed(2);
            dto.remaining_balance = Number(sibFin.remaining_balance).toFixed(2);
            dto.payment_status = sibFin.payment_status;
          }
          return dto;
        });
        sibling_reservations = enrichedSibs;
      } catch (sibErr) {
        console.warn('[GET /api/reservations/:id] Sibling query error:', sibErr);
      }
    }

    // Bounded Parallel Stage 3 (max 2 tasks): precheckin_eligibility & authoritative_financials
    let precheckin_eligibility: any = null;
    let authoritative_financials: any = null;
    const responseData: any = { ...data };

    await Promise.all([
      (async () => {
        try {
          precheckin_eligibility = await evaluatePreCheckinEligibility(pool, propertyId, reservationId);
        } catch (_peErr) {
          console.warn('[GET /api/reservations/:id] precheckin_eligibility evaluation error:', _peErr);
          precheckin_eligibility = {
            eligible: false,
            guest_name_ok: false,
            guest_phone_ok: false,
            identity_ok: false,
            payment_ok: false,
            payment_evidence_ok: false,
            guarantee_ok: false,
            room_ready_ok: false,
            missing: [{ code: 'PRECHECKIN_EVALUATION_FAILED', label: 'Kesiapan check-in belum dapat diverifikasi' }]
          };
        }
      })(),
      (async () => {
        try {
          const folioFinancial = await calculateReservationFinancials(pool, reservationId, propertyId);
          const authoritativeRemainingBalance = Number.isFinite(folioFinancial?.remaining_balance)
            ? Number(folioFinancial.remaining_balance)
            : null;
          const hotelCollectible = await calculateHotelCollectibleBalance(
            pool,
            reservationId,
            propertyId,
            row.payment_responsibility,
            folioFinancial
          );
          authoritative_financials = {
            total_price: folioFinancial?.total_price ?? null,
            amount_paid: folioFinancial?.amount_paid ?? null,
            applied_deposit: folioFinancial?.applied_deposit ?? null,
            remaining_balance: authoritativeRemainingBalance,
            hotel_collectible_total: hotelCollectible.hotel_collectible_total,
            hotel_collectible_remaining_balance: hotelCollectible.hotel_collectible_remaining_balance,
            payment_responsibility: hotelCollectible.payment_responsibility,
            payment_status: folioFinancial?.payment_status ?? null,
          };
          if (folioFinancial && Number.isFinite(folioFinancial.total_price)) {
            responseData.total_price = Number(folioFinancial.total_price).toFixed(2);
            responseData.amount_paid = Number(folioFinancial.amount_paid).toFixed(2);
            responseData.applied_deposit = Number(folioFinancial.applied_deposit).toFixed(2);
            responseData.remaining_balance = Number(folioFinancial.remaining_balance).toFixed(2);
            responseData.payment_status = folioFinancial.payment_status;
          }
        } catch (_finErr) {
          console.warn('[GET /api/reservations/:id] authoritative_financials evaluation error:', _finErr);
        }
      })(),
    ]);

    res.json({
      status: 'OK',
      data: {
        ...responseData,
        readiness,
        checkout_inspection,
        stayover_cleaning,
        require_checkout_inspection: requireCheckoutInspection,
        sibling_reservations,
        rate_snapshot,
        primary_guest: primary_guest_data,
        precheckin_eligibility,
        authoritative_financials,
        checkin_progress: buildCheckinProgressSummary(sibling_reservations)
      }
    });
  } catch (err: any) {
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ status: 'ERROR', code: err.code, message: err.message });
    }
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.get('/api/bookings/create-availability', requireAuth, async (req: any, res: any) => {
  try {
    const availability = await getBookingCreateAvailability(pool, {
      propertyId: Number(req.query.property_id),
      checkIn: String(req.query.check_in || ''),
      checkOut: req.query.check_out != null ? String(req.query.check_out) : null,
      stayType: String(req.query.stay_type || 'OVERNIGHT').toUpperCase() as 'OVERNIGHT' | 'DAY_USE' | 'TRANSIT',
      startAt: req.query.start_at != null ? String(req.query.start_at) : null,
      endAt: req.query.end_at != null ? String(req.query.end_at) : null
    });
    return res.json({ status: 'OK', data: availability });
  } catch (err: any) {
    return res.status(err?.statusCode || 400).json({
      status: 'ERROR',
      code: err?.code,
      message: err?.message || 'Gagal memuat ketersediaan kamar untuk Quick Booking.'
    });
  }
});

// GET booking by BID (new read-only endpoint)
app.get('/api/bookings/:bid', async (req, res) => {
  const bidParam = String(req.params.bid || '').toUpperCase().trim();
  if (!bidParam) {
    return res.status(400).json({ status: 'ERROR', message: 'BID is required' });
  }

  try {
    const propertyId = parsePropertyId(req.query.property_id, 'property_id');
    await assertPropertyExists(pool, propertyId);

    const result = await pool.query(
      `SELECT
        id as booking_id,
        bid,
        property_id,
        guest_name_snapshot,
        guest_phone_snapshot,
        booking_source,
        channel,
        booking_status,
        currency_code,
        legacy_booking_number,
        created_at,
        updated_at
      FROM bookings
      WHERE UPPER(bid) = $1`,
      [bidParam]
    );

    if (!hasRows(result)) {
      return res.status(404).json({ status: 'ERROR', message: 'booking not found' });
    }

    const booking = result.rows[0];
    if (booking.property_id != null && Number(booking.property_id) !== propertyId) {
      return res.status(403).json({ status: 'ERROR', code: 'PROPERTY_MISMATCH', message: 'booking does not belong to this property' });
    }

    res.json({ status: 'OK', data: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

// GET child reservations for a booking (new read-only endpoint)
app.get('/api/bookings/:bid/reservations', async (req, res) => {
  const bidParam = String(req.params.bid || '').toUpperCase().trim();
  if (!bidParam) {
    return res.status(400).json({ status: 'ERROR', message: 'BID is required' });
  }

  try {
    const propertyId = parsePropertyId(req.query.property_id, 'property_id');
    await assertPropertyExists(pool, propertyId);

    // First get the booking
    const bookingResult = await pool.query(
      `SELECT id, property_id FROM bookings WHERE UPPER(bid) = $1`,
      [bidParam]
    );

    if (!hasRows(bookingResult)) {
      return res.status(404).json({ status: 'ERROR', message: 'booking not found' });
    }

    const booking = bookingResult.rows[0];
    if (booking.property_id != null && Number(booking.property_id) !== propertyId) {
      return res.status(403).json({ status: 'ERROR', code: 'PROPERTY_MISMATCH', message: 'booking does not belong to this property' });
    }

    const bookingId = booking.id;

    // Then get all reservations for this booking
    const reservationsResult = await pool.query(
      `SELECT
        r.*,
        r.id as reservation_id,
        r.booking_number as legacy_booking_number,
        b.bid,
        b.id as booking_id_value
      FROM reservations r
      JOIN bookings b ON b.id = r.booking_id
      WHERE r.booking_id = $1
      ORDER BY r.stay_sequence ASC`,
      [bookingId]
    );

    res.json({ status: 'OK', data: reservationsResult.rows.map(withReservationHotelDates) });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

// POST add a single reservation child to an existing booking (Add-Room-to-Group Phase 1)
app.post('/api/bookings/:bid/reservations', async (req, res) => {
  // Idempotency key is REQUIRED for this endpoint
  const idempotencyKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
  if (!idempotencyKey || String(idempotencyKey).trim() === '') {
    return res.status(400).json({
      status: 'ERROR',
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      message: 'Idempotency-Key header is required for adding rooms to booking'
    });
  }

  const bidParam = String(req.params.bid || '').toUpperCase().trim();
  if (!bidParam) {
    return res.status(400).json({ status: 'ERROR', message: 'BID is required' });
  }
  try {
  const payload = req.body || {};
  const propertyId = parsePropertyId(payload.property_id, 'property_id');
  await assertPropertyExists(pool, propertyId);

  // Reject unsupported financial fields explicitly
  const forbiddenFinancialFields = [
    'amount_paid',
    'payment_method',
    'discount_amount',
    'discount_percent',
    'discount_reason',
    'manual_override',
    'manual_override_reason',
    'bukti_bayar_path',
    'quote_grand_total',
    'balance',
    'remaining_balance',
    'payment_status'
  ];
  for (const field of forbiddenFinancialFields) {
    if (payload[field] !== undefined && payload[field] !== null) {
      return res.status(400).json({
        status: 'ERROR',
        code: 'UNSUPPORTED_ADD_ROOM_FINANCIAL_FIELDS',
        message: `Field '${field}' is not supported for adding room to booking`
      });
    }
  }

  const requiredFields = ['room_id', 'guest_name', 'check_in', 'check_out', 'rate_plan_id'];
  for (const field of requiredFields) {
    if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
      return res.status(400).json({ status: 'ERROR', code: `${field.toUpperCase()}_REQUIRED`, message: `${field} is required` });
    }
  }


    const result = await addRoomToBooking(pool, bidParam, {
      property_id: propertyId,
      room_id: Number(payload.room_id),
      rate_plan_id: Number(payload.rate_plan_id),
      guest_name: String(payload.guest_name || '').trim(),
      guest_phone: payload.guest_phone ? String(payload.guest_phone) : null,
      guest_segment: payload.guest_segment ? String(payload.guest_segment) : null,
      check_in: payload.check_in,
      check_out: payload.check_out,
      stay_type: payload.stay_type || 'OVERNIGHT',
      start_at: payload.start_at || null,
      end_at: payload.end_at || null,
      created_by: payload.created_by ? String(payload.created_by) : (resolveAuditActorName(req) || null),
      correlation_id: payload.correlation_id || null,
      special_requests: payload.special_requests || null,
      ktp_path: payload.ktp_path || null,
    });

    // Broadcast event after successful commit (same pattern as POST /api/reservations)
    try {
      broadcastEvent('ReservationCreated', {
        reservation_id: result.data.reservation.id,
        reservation_number: result.data.reservation.booking_number,
        bid: result.data.bid,
        booking_id: result.data.booking_id,
        status: 'BOOKED',
        guest: { name: payload.guest_name, phone: payload.guest_phone },
        room_id: result.data.reservation.room_id,
        check_in: result.data.reservation.check_in,
        check_out: result.data.reservation.check_out,
        stay_sequence: result.data.stay_sequence,
        total_price: result.data.reservation.total_price,
        correlation_id: result.data.correlation_id,
        timestamp: new Date().toISOString()
      }, propertyId);
    } catch (broadcastErr) {
      console.error('Failed to broadcast ReservationCreated', broadcastErr);
    }

    await persistIdempotencyResult(req, res, 201, result);
    return res.status(201).json(result);
  } catch (err: any) {
    if (isRoomOverlapViolation(err)) {
      await persistIdempotencyResult(req, res, 409, ROOM_OVERLAP_RESPONSE);
      return sendRoomOverlapConflict(res);
    }
    const statusCode = err.statusCode || 500;
    const code = err.code || 'INTERNAL_ERROR';
    const message = err.message || 'Internal server error';
    const responseObj: any = { status: 'ERROR', code, message };
    if (err.conflictDetails) {
      responseObj.conflict_details = err.conflictDetails;
    }
    await persistIdempotencyResult(req, res, statusCode, responseObj);
    return res.status(statusCode).json(responseObj);
  }
});

app.patch('/api/bookings/:bid', async (req, res) => {
  const bidParam = String(req.params.bid || '').toUpperCase().trim();
  if (!bidParam) {
    return res.status(400).json({ status: 'ERROR', message: 'BID is required' });
  }

  const payload = req.body || {};
  const allowedStatuses = ['ACTIVE', 'CANCELLED', 'COMPLETED'];
  const bookingStatus = typeof payload.booking_status === 'string' ? payload.booking_status.toUpperCase() : null;

  if (bookingStatus && !allowedStatuses.includes(bookingStatus)) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid booking_status' });
  }

  if (bookingStatus === 'CANCELLED') {
    return res.status(409).json({
      status: 'ERROR',
      message: 'booking_status=CANCELLED is not allowed through PATCH; use POST /api/bookings/:bid/cancel'
    });
  }

  if (bookingStatus === 'COMPLETED') {
    return res.status(409).json({
      status: 'ERROR',
      message: 'booking_status=COMPLETED is not allowed through PATCH; use the authoritative checkout/completion flow'
    });
  }

  try {
    const propertyId = parsePropertyId(req.body.property_id, 'property_id');
    await assertPropertyExists(pool, propertyId);

    const result = await pool.query(
      `SELECT * FROM bookings WHERE UPPER(bid) = $1`,
      [bidParam]
    );

    if (!hasRows(result)) {
      return res.status(404).json({ status: 'ERROR', message: 'booking not found' });
    }

    const booking = result.rows[0];
    if (booking.property_id != null && Number(booking.property_id) !== propertyId) {
      return res.status(403).json({ status: 'ERROR', code: 'PROPERTY_MISMATCH', message: 'booking does not belong to this property' });
    }

    const updatedBooking = await pool.query(
      `UPDATE bookings
       SET guest_name_snapshot = COALESCE($1, guest_name_snapshot),
           guest_phone_snapshot = COALESCE($2, guest_phone_snapshot),
           channel = COALESCE($3, channel),
           booking_status = COALESCE($4, booking_status),
           currency_code = COALESCE($5, currency_code),
           legacy_booking_number = COALESCE($6, legacy_booking_number),
           updated_at = NOW()
       WHERE id = $7
       RETURNING *;`,
      [
        payload.guest_name_snapshot ?? null,
        payload.guest_phone_snapshot ?? null,
        payload.channel ?? null,
        bookingStatus,
        payload.currency_code ?? null,
        payload.legacy_booking_number ?? null,
        booking.id,
      ]
    );

    res.json({ status: 'OK', data: updatedBooking.rows[0] });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.post('/api/bookings/:bid/cancel', async (req, res) => {
  const bidParam = String(req.params.bid || '').toUpperCase().trim();
  if (!bidParam) {
    return res.status(400).json({ status: 'ERROR', message: 'BID is required' });
  }

  const correlationId = req.headers['x-correlation-id'] || null;
  const client = await pool.connect();

  try {
    const propertyId = parsePropertyId(req.body.property_id, 'property_id');
    await assertPropertyExists(pool, propertyId);

    await client.query('BEGIN');

    const bookingResult = await client.query(
      `SELECT *
       FROM bookings
       WHERE UPPER(bid) = $1
       FOR UPDATE`,
      [bidParam]
    );

    if (!hasRows(bookingResult)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'booking not found' });
    }

    const booking = bookingResult.rows[0];

    if (booking.property_id != null && Number(booking.property_id) !== propertyId) {
      await client.query('ROLLBACK');
      return res.status(403).json({ status: 'ERROR', code: 'PROPERTY_MISMATCH', message: 'booking does not belong to this property' });
    }

    const reservationsResult = await client.query(
      `SELECT *
       FROM reservations
       WHERE booking_id = $1
       ORDER BY stay_sequence, id
       FOR UPDATE`,
      [booking.id]
    );

    if (!hasRows(reservationsResult)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        message: 'booking has no linked reservations and cannot be cancelled through this flow'
      });
    }

    const childReservations = reservationsResult.rows;

    // Validate all children before any inventory or lifecycle mutation.
    for (const reservation of childReservations) {
      const childStatus = String(reservation.status || '').toUpperCase();

      if (childStatus === 'BOOKED' || childStatus === 'CANCELLED') {
        continue;
      }

      if (childStatus === 'CHECKED_IN') {
        await client.query('ROLLBACK');
        return res.status(409).json({
          status: 'ERROR',
          message: `booking cannot be cancelled because reservation ${reservation.id} is CHECKED_IN`
        });
      }

      if (childStatus === 'CHECKED_OUT') {
        await client.query('ROLLBACK');
        return res.status(409).json({
          status: 'ERROR',
          message: `booking cannot be cancelled because reservation ${reservation.id} is CHECKED_OUT`
        });
      }

      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        message: `booking cannot be cancelled because reservation ${reservation.id} has unsupported status ${childStatus || 'UNKNOWN'}`
      });
    }

    const bookingAlreadyCancelled = String(booking.booking_status || '').toUpperCase() === 'CANCELLED';
    const allChildrenCancelled = childReservations.every(
      (reservation: any) => String(reservation.status || '').toUpperCase() === 'CANCELLED'
    );

    if (bookingAlreadyCancelled && allChildrenCancelled) {
      await client.query('COMMIT');
      return res.json({
        status: 'SUCCESS',
        data: booking,
        message: 'booking already cancelled'
      });
    }

    const releaseByKey = new Map<string, { roomTypeId: number; roomTypeName: string; date: string; delta: number }>();
    for (const reservation of childReservations) {
      const childStatus = String(reservation.status || '').toUpperCase();
      if (childStatus === 'CANCELLED') continue;

      const roomTypeResult = await client.query(
        `SELECT r.room_type_id, rt.name AS room_type
         FROM rooms r
         JOIN room_types rt ON rt.id = r.room_type_id
         WHERE r.id = $1`,
        [reservation.room_id]
      );

      if (!hasRows(roomTypeResult)) {
        throw new Error(`INVENTORY_INTEGRITY_ERROR: room not found for reservation ${reservation.id}`);
      }

      const roomTypeIdent = toRoomTypeIdentity(roomTypeResult.rows[0].room_type_id, roomTypeResult.rows[0].room_type);
      const roomTypeId = requireCanonicalRoomTypeId(roomTypeIdent, `booking cancellation reservation ${reservation.id}`);

      const occupiedDates = enumerateHotelDates(reservation.check_in, reservation.check_out).sort();

      if (occupiedDates.length === 0) {
        throw new Error(`INVENTORY_INTEGRITY_ERROR: invalid stay range for reservation ${reservation.id}`);
      }

      for (const date of occupiedDates) {
        const key = canonicalAvailabilityKey(roomTypeId, date);
        const current = releaseByKey.get(key);
        if (current) current.delta += 1;
        else releaseByKey.set(key, { roomTypeId, roomTypeName: roomTypeIdent.roomTypeName, date, delta: 1 });
      }
    }

    const releaseEntries = Array.from(releaseByKey.values()).sort((a, b) =>
      a.roomTypeId - b.roomTypeId || a.date.localeCompare(b.date)
    );
    const availabilityRows = await lockCanonicalAvailabilityRows(client, releaseEntries);
    for (const entry of releaseEntries) {
      const row = availabilityRows.get(canonicalAvailabilityKey(entry.roomTypeId, entry.date))!;
      if (row.reservedQty < entry.delta) {
        throw new Error(
          `INVENTORY_INTEGRITY_ERROR: reserved_qty underflow for ${entry.roomTypeName} on ${entry.date} (reserved_qty=${row.reservedQty}, release=${entry.delta})`
        );
      }
    }
    for (const entry of releaseEntries) {
      await mutateCanonicalAvailabilityRow(
        client,
        availabilityRows.get(canonicalAvailabilityKey(entry.roomTypeId, entry.date))!,
        -entry.delta
      );
    }

    for (const reservation of childReservations) {
      const childStatus = String(reservation.status || '').toUpperCase();
      if (childStatus === 'CANCELLED') continue;

      const updatedReservation = await client.query(
        `UPDATE reservations
          SET status = 'CANCELLED',
              stay_status = 'CANCELLED',
              cancelled_at = CURRENT_TIMESTAMP
          WHERE id = $1
            AND status = 'BOOKED'
          RETURNING *`,
        [reservation.id]
      );

      if (!hasRows(updatedReservation)) {
        throw new Error(`CANCELLATION_INTEGRITY_ERROR: reservation ${reservation.id} was not updated`);
      }

      const cancelActor = req?.user?.username || req?.user?.full_name || (req?.user as any)?.name || req.body?.actor || undefined;
      await restoreAllReservationEffectsOnCancelOrVoid({
        client,
        propertyId: Number(booking.property_id),
        reservationId: Number(reservation.id),
        actorUserId: (req?.user as any)?.id || null,
        actorName: cancelActor || 'Staff',
      });
      await client.query(
        `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        ['PMS', 'CANCEL', 'RESERVATION', reservation.id, JSON.stringify({ ...updatedReservation.rows[0], ...(cancelActor ? { actor: cancelActor, actor_name_snapshot: cancelActor } : {}) }), correlationId, booking.property_id]
      );
    }

    const updatedBookingResult = await client.query(
      `UPDATE bookings
       SET booking_status = 'CANCELLED',
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [booking.id]
    );

    const updatedBooking = updatedBookingResult.rows[0];

    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      ['PMS', 'CANCEL', 'BOOKING', booking.id, JSON.stringify(updatedBooking), correlationId, booking.property_id]
    );

    await client.query('COMMIT');

    res.json({ status: 'SUCCESS', data: updatedBooking });
  } catch (err: any) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('Booking cancellation rollback failed', rollbackErr);
    }

    const message = String(err?.message || err);
    const status = message.includes('INVENTORY_INTEGRITY_ERROR') || message.includes('CANCELLATION_INTEGRITY_ERROR') ? 409 : 500;
    res.status(status).json({ status: 'ERROR', message });
  } finally {
    client.release();
  }
});

// ─── RESERVATION AUDIT LOG — helpers ──────────────────────────────────────────

// Cursor format: "<YYYY-MM-DD HH24:MI:SS.US>|<audit_id>"
// 26-char fixed timestamp (incl. 6-digit microseconds) + '|' + positive integer.
const CURSOR_TS_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}$/;
const CURSOR_ID_MAX = 2147483647; // INTEGER max

function parseAuditCursor(cursorParam: string): { ts: string; id: number } | null {
  const sepIdx = cursorParam.lastIndexOf('|');
  if (sepIdx === -1) return null;
  const ts = cursorParam.substring(0, sepIdx);
  const idStr = cursorParam.substring(sepIdx + 1);
  if (!CURSOR_TS_PATTERN.test(ts)) return null;
  if (!/^\d+$/.test(idStr)) return null;
  const id = parseInt(idStr, 10);
  if (!Number.isInteger(id) || id <= 0 || id > CURSOR_ID_MAX) return null;

  // Full calendar validation: year AD >= 1, month 1-12, day within the
  // actual month length (leap-year aware). Keeps the 6-digit microseconds
  // intact and rejects any timestamp that to_char would never emit.
  const parts = ts.split(/[-:.\s]/);
  if (parts.length !== 7) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const hour = Number(parts[3]);
  const minute = Number(parts[4]);
  const second = Number(parts[5]);
  const us = parts[6];

  if (year < 1) return null; // year 0000 is not a valid AD year
  if (month < 1 || month > 12) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (!/^\d{6}$/.test(us)) return null;

  // Days per month (index 1-12)
  const daysInMonth = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const isLeap = (y: number) => (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0));
  const maxDay = month === 2 && isLeap(year) ? 29 : daysInMonth[month];
  if (day < 1 || day > maxDay) return null;

  return { ts, id };
}

// Strict limit validation: integer 1–100, reject silently-clamped parseInt
function parseAuditLimit(raw: any): number | null {
  if (raw === undefined || raw === null) return 30; // omitted → default
  const s = String(raw);
  if (s === '') return 30; // explicit empty param → default
  if (!/^\d+$/.test(s)) return null; // any whitespace / junk / negative / decimal → reject
  const n = parseInt(s, 10);
  if (!Number.isInteger(n) || n < 1 || n > 100) return null;
  return n;
}

// Derive actor: prefer historical name snapshot actually written by the writer.
// Do NOT display actor_user_id as a name. Candidate must be a valid string.
function deriveActor(row: any, payload: any): string {
  // 1) Snapshot name fields actually written in new_value by PMS/PAYMENT/DEPOSIT writers
  if (payload && typeof payload === 'object') {
    for (const key of ['actor_name_snapshot', 'actor_name', 'performed_by', 'actor', 'edited_by', 'checked_in_by', 'checked_out_by', 'cancelled_by', 'created_by']) {
      const v = payload[key];
      if (typeof v === 'string' && v.trim() && v.trim() !== 'USER') return v.trim();
    }
    for (const key of ['actor_name_snapshot', 'actor_name', 'performed_by', 'actor', 'edited_by']) {
      const v = payload[key];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  // 2) actor_user_id column is a user ID — NOT a display name.
  //    Do not surface it as actor. Fall through to "Tidak tercatat".
  return 'Tidak tercatat';
}

function resolveAuditActorName(req: any, explicitActor?: unknown): string | undefined {
  const candidates = [
    explicitActor,
    req?.body?.actor_name_snapshot,
    req?.body?.actor_name,
    req?.body?.actor,
    req?.user?.username,
    req?.user?.full_name,
    (req?.user as any)?.name,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim() && c.trim() !== 'USER') {
      return c.trim();
    }
  }
  if (typeof explicitActor === 'string' && explicitActor.trim()) {
    return explicitActor.trim();
  }
  return undefined;
}

// Human-readable summary from module:action. Amount only when finite number.
function buildAuditSummary(module: string | null, action: string | null, payload: any): string {
  const ma = `${module || ''}:${action || ''}`;
  const fmtRp = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;
  const safeAmount = (p: any): number | null => {
    if (p && typeof p === 'object' && p.amount != null) {
      const n = Number(p.amount);
      if (Number.isFinite(n)) return n;
    }
    return null;
  };
  const safeCleanLabel = (val: unknown): string | null => {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > 80) return null;
    return trimmed;
  };
  switch (ma) {
    case 'PMS:CREATE': return 'Reservasi dibuat';
    case 'PMS:UPDATE': return 'Reservasi diperbarui';
    case 'PMS:UPDATE_RESERVATION_DETAIL': {
      if (payload && typeof payload === 'object' && payload.before && payload.after) {
        const b = payload.before;
        const a = payload.after;
        const changes: string[] = [];
        if (b.check_in && a.check_in && (String(b.check_in) !== String(a.check_in) || String(b.check_out) !== String(a.check_out))) {
          changes.push('tanggal menginap');
        }
        if (b.room_id != null && a.room_id != null && Number(b.room_id) !== Number(a.room_id)) {
          changes.push('kamar');
        }
        if (
          (b.ktp_path !== undefined && a.ktp_path !== undefined && b.ktp_path !== a.ktp_path) ||
          (b.primary_guest_id !== undefined && a.primary_guest_id !== undefined && b.primary_guest_id !== a.primary_guest_id)
        ) {
          changes.push('KTP/identitas');
        }
        if (b.discount_amount !== undefined && a.discount_amount !== undefined && Number(b.discount_amount || 0) !== Number(a.discount_amount || 0)) {
          changes.push('diskon');
        }
        if (b.total_price !== undefined && a.total_price !== undefined && Number(b.total_price || 0) !== Number(a.total_price || 0) && !changes.includes('diskon')) {
          changes.push('tarif');
        }
        if (changes.length > 0) {
          return `Reservasi diperbarui (${changes.join(', ')})`;
        }
      }
      return 'Reservasi diperbarui';
    }
    case 'PMS:ADD_ROOM': return 'Tambah kamar reservasi';
    case 'PMS:BOOKED_RATE_CORRECTION': return 'Koreksi tarif reservasi';
    case 'PMS:RESERVATION_SPECIAL_REQUESTS_UPDATED': return 'Catatan reservasi diperbarui';
    case 'PMS:CANCEL':
    case 'PMS:LEGACY_PRE_LEDGER_CANCELLATION':
      return 'Reservasi dibatalkan';
    case 'PMS:CHECK_IN': return 'Check-in selesai';
    case 'PMS:CHECK_OUT':
    case 'PMS:COMPLETE':
      return 'Check-out selesai';
    case 'PMS:EXTEND': return 'Check-out diperpanjang';
    case 'PMS:SHORTEN': return 'Check-out dipotong';
    case 'PMS:ROOM_MOVE': return 'Pindah kamar';
    case 'PMS:CHECKOUT_ROOM_CHECK_REQUESTED': return 'Inspeksi kamar diminta';
    case 'PMS:CHECKOUT_INSPECTION_PASSED':
    case 'PMS:CHECKOUT_ROOM_CHECK_PASSED':
      return 'Inspeksi kamar selesai';
    case 'PMS:CHECKOUT_INSPECTION_ISSUE_FOUND':
    case 'PMS:CHECKOUT_ROOM_CHECK_ISSUE':
      return 'Temuan inspeksi kamar';
    case 'IDENTITY_CUSTODY:IDENTITY_CUSTODY_HELD': {
      const docType = safeCleanLabel(payload?.document_type);
      return docType ? `Tambah jaminan identitas (${docType})` : 'Tambah jaminan identitas';
    }
    case 'IDENTITY_CUSTODY:IDENTITY_CUSTODY_RETURNED': {
      const docType = safeCleanLabel(payload?.document_type);
      return docType ? `Kembalikan jaminan identitas (${docType})` : 'Kembalikan jaminan identitas';
    }
    case 'IDENTITY:IDENTITY_DOCUMENT_CONFIRMED':
    case 'IDENTITY:IDENTITY_DOCUMENT_STORED':
      return 'Verifikasi KTP / identitas tamu';
    case 'IDENTITY:IDENTITY_DOCUMENT_REPLACED':
    case 'IDENTITY:PRIMARY_GUEST_IDENTITY_REPLACED':
    case 'GUEST_CRM:PRIMARY_GUEST_REPLACE':
      return 'Ganti KTP / identitas tamu';
    case 'GUEST_CRM:RESERVATION_GUEST_UPDATE':
      return 'Data identitas tamu diperbarui';
    case 'PAYMENT:PAYMENT_CREATED': {
      const amt = safeAmount(payload);
      return amt != null ? `Pembayaran ${fmtRp(amt)}` : 'Pembayaran dicatat';
    }
    case 'PAYMENT:PAYMENT_CORRECTED': {
      const amt = safeAmount(payload);
      return amt != null ? `Koreksi pembayaran ${fmtRp(amt)}` : 'Koreksi pembayaran dicatat';
    }
    case 'PAYMENT:PAYMENT_VOIDED':
    case 'PAYMENT:PAYMENT_REVOKED':
      return 'Pembayaran dibatalkan';
    case 'PAYMENT:PAYMENT_EVIDENCE_UPLOADED':
      return 'Bukti pembayaran diunggah';
    case 'PAYMENT:PAYMENT_EVIDENCE_REPLACED':
      return 'Bukti pembayaran diganti';
    case 'PAYMENT:PAYMENT_EVIDENCE_DEACTIVATED':
      return 'Bukti pembayaran dihapus';
    case 'DEPOSIT:DEPOSIT_RECEIVED':
    case 'DEPOSIT:DEPOSIT_CREATED': {
      const amt = safeAmount(payload);
      return amt != null ? `Tambah jaminan deposit ${fmtRp(amt)}` : 'Tambah jaminan deposit';
    }
    case 'DEPOSIT:DEPOSIT_APPLIED': {
      const amt = safeAmount(payload);
      return amt != null ? `Deposit diterapkan (${fmtRp(amt)})` : 'Deposit diterapkan';
    }
    case 'DEPOSIT:DEPOSIT_REFUNDED':
    case 'DEPOSIT:DEPOSIT_CLEARED': {
      const amt = safeAmount(payload);
      return amt != null ? `Kembalikan jaminan deposit (${fmtRp(amt)})` : 'Kembalikan jaminan deposit';
    }
    case 'DEPOSIT:DEPOSIT_REVERSED':
      return 'Jaminan deposit dibatalkan';
    case 'DEPOSIT:DEPOSIT_UNAPPLIED':
      return 'Deposit tidak diterapkan';
    case 'STAY_CHARGE:EXTRA_BED_POSTED':
    case 'STAY_CHARGE:EXTRA_PERSON_POSTED':
    case 'STAY_CHARGE:EARLY_CHECKIN_POSTED':
    case 'STAY_CHARGE:LATE_CHECKOUT_POSTED':
    case 'STAY_CHARGE:UPGRADE_ROOM_POSTED':
    case 'STAY_CHARGE:PENALTY_POSTED':
    case 'STAY_CHARGE:OTHER_POSTED': {
      const fe = payload?.folio_entry;
      const desc = safeCleanLabel(fe?.description) || safeCleanLabel(payload?.description);
      const amt = safeAmount(fe) ?? safeAmount(payload);
      if (desc && amt != null) return `Tambah biaya: ${desc} (${fmtRp(amt)})`;
      if (desc) return `Tambah biaya: ${desc}`;
      return 'Tambah biaya tambahan';
    }
    case 'STAY_CHARGE:FOLIO_ENTRY_VOIDED': {
      const desc = safeCleanLabel(payload?.original_entry?.description) || safeCleanLabel(payload?.description);
      return desc ? `Batalkan biaya: ${desc}` : 'Biaya tambahan dibatalkan';
    }
    case 'STAY_CHARGE:FOLIO_ENTRY_CORRECTED': {
      const desc = safeCleanLabel(payload?.replacement_entry?.description) || safeCleanLabel(payload?.original_entry?.description);
      return desc ? `Koreksi biaya: ${desc}` : 'Biaya tambahan dikoreksi';
    }
    default:
      return 'Aktivitas tercatat';
  }
}

// ─── RESERVATION AUDIT LOG — endpoint ─────────────────────────────────────────
app.get('/api/reservations/:id/audit', requireAuth, async (req: any, res) => {
  const rawResId = req.params.id;
  // Strict: digits-only string, positive, within INTEGER range (SERIAL column).
  if (!/^\d+$/.test(rawResId)) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Reservation ID must be a positive integer' });
  }
  const reservationId = parseInt(rawResId, 10);
  if (reservationId <= 0 || reservationId > CURSOR_ID_MAX) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Reservation ID must be a positive integer' });
  }

  try {
    // 1) Scope check BEFORE assertPropertyExists / data read
    const propertyId = assertPropertyId(req.query);
    await assertPropertyScope(req, propertyId);
    await assertPropertyExists(pool, propertyId);
    await assertReservationBelongsToProperty(pool, reservationId, propertyId);

    // 1b) Resolve the property's IANA timezone for display-timezone rendering.
    //     audit_logs.timestamp is a naive TIMESTAMP (no zone stored); per the
    //     established codebase convention (reportsRouter "explicit UTC -> zone
    //     projection", dailyKpiService "treat stored clock as UTC") the stored
    //     wall-clock is interpreted as UTC and re-projected to the property's
    //     IANA zone for display ONLY. The stored column, ORDER BY, and keyset
    //     cursor are all kept on the raw naive value so ordering and
    //     pagination stability are unaffected by the display conversion.
    const tzRes = await pool.query('SELECT timezone FROM properties WHERE id = $1', [propertyId]);
    const propertyTz = resolvePropertyTimezone(tzRes.rows[0] ? tzRes.rows[0].timezone : null);

    // 2) Strict limit validation
    const limit = parseAuditLimit(req.query.limit);
    if (limit === null) {
      return res.status(400).json({ status: 'ERROR', code: 'INVALID_LIMIT', message: 'limit must be an integer between 1 and 100' });
    }

    // 3) Cursor parsing & strict validation
    let cursorTs: string | null = null;
    let cursorId: number | null = null;
    const cursorParam = req.query.cursor != null ? String(req.query.cursor) : '';
    if (cursorParam) {
      const parsed = parseAuditCursor(cursorParam);
      if (parsed === null) {
        return res.status(400).json({ status: 'ERROR', code: 'INVALID_CURSOR', message: 'Invalid cursor format' });
      }
      cursorTs = parsed.ts;
      cursorId = parsed.id;
    }

    // 4) Build query with parameterized LIMIT
    //    $1 = property_id, $2 = record_id, [cursor: $3 ts, $4 id],
    //    [tz param], [limit+1]. tz is parameterized (never hard-coded offset).
    const whereClause = `
      WHERE al.property_id = $1
        AND al.entity IN ('RESERVATION', 'RESERVATION_FOLIO')
        AND al.record_id = $2`;

    let paginationClause = '';
    const params: any[] = [propertyId, String(reservationId)];
    if (cursorTs && cursorId !== null) {
      params.push(cursorTs, cursorId);
      paginationClause = `
        AND (al.timestamp, al.audit_id) < ($3::timestamp, $4)`;
    }

    // Property timezone is parameterized for the display-only projection.
    // The naive stored column (ORDER BY + keyset cursor) is never zone-shifted.
    params.push(propertyTz);
    const tzPlaceholder = `$${params.length}`;

    // Parameterize LIMIT (not string-interpolated)
    params.push(limit + 1);
    const limitPlaceholder = `$${params.length}`;

    const result = await pool.query(
      `SELECT al.audit_id,
              al.module,
              al.action,
              to_char(al.timestamp, 'YYYY-MM-DD HH24:MI:SS.US') AS timestamp_text,
              to_char(al.timestamp AT TIME ZONE 'UTC' AT TIME ZONE ${tzPlaceholder}, 'YYYY-MM-DD HH24:MI:SS.US') AS timestamp_display,
              al.actor_user_id,
              al.new_value
       FROM audit_logs al
       ${whereClause}
       ${paginationClause}
       ORDER BY al.timestamp DESC, al.audit_id DESC
       LIMIT ${limitPlaceholder}`,
      params
    );

    const hasMore = result.rows.length > limit;
    const rows = hasMore ? result.rows.slice(0, limit) : result.rows;

    // 5) Map to redacted DTO — never expose raw new_value
    const entries = rows.map((row: any) => {
      let payload: any = null;
      try { payload = row.new_value ? JSON.parse(row.new_value) : null; } catch (_e) { payload = null; }

      const actor = deriveActor(row, payload);
      const summary = buildAuditSummary(row.module, row.action, payload);
      // formatted_time: display projection of the naive timestamp into the
      // property's IANA zone. Raw timestamp_text is kept ONLY for next_cursor
      // (keyset stability) and is never shown to the user.
      const tsDisplay: string = row.timestamp_display || '';
      const formattedTime = tsDisplay.substring(0, 19);

      return {
        audit_id: row.audit_id,
        module: row.module,
        action: row.action,
        summary,
        actor,
        formatted_time: formattedTime,
      };
    });

    // 6) next_cursor from last row of this page; null on last page
    let nextCursor: string | null = null;
    if (hasMore && rows.length > 0) {
      const lastRow = rows[rows.length - 1];
      nextCursor = `${lastRow.timestamp_text}|${lastRow.audit_id}`;
    }

    res.json({
      status: 'OK',
      data: entries,
      has_more: hasMore,
      next_cursor: nextCursor,
    });
  } catch (err: any) {
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ status: 'ERROR', code: err.code, message: err.message });
    }
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.get('/api/rooms/:id/audit', async (req, res) => {
  const roomId = Number(req.params.id);
  try {
    const propertyId = parsePropertyId(req.query.property_id, 'property_id');
    await assertPropertyExists(pool, propertyId);
    await assertRoomBelongsToProperty(pool, roomId, propertyId);

    const result = await pool.query(
      `SELECT * FROM audit_logs
       WHERE entity = 'ROOM' AND record_id = $1 AND property_id = $2
       ORDER BY timestamp DESC, audit_id DESC
       LIMIT 20`,
      [String(roomId), propertyId]
    );
    res.json({ status: 'OK', data: result.rows });
  } catch (err: any) {
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ status: 'ERROR', code: err.code, message: err.message });
    }
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.patch('/api/reservations/:id', async (req, res) => {
  const reservationId = Number(req.params.id);
  const payload = req.body || {};

  if (!Number.isFinite(reservationId)) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid reservation id' });
  }

  const incomingKeys = Object.keys(payload).filter((key) => payload[key] !== undefined);
  const criticalKeys = incomingKeys.filter((key) => RESERVATION_PATCH_CRITICAL_KEYS.has(key));
  if (criticalKeys.length > 0) {
    return res.status(409).json({
      status: 'ERROR',
      message: `reservation lifecycle fields must be changed through authoritative workflows: ${criticalKeys.join(', ')}`
    });
  }

  const unknownKeys = incomingKeys.filter((key) => !RESERVATION_PATCH_ALLOWLIST.has(key));
  if (unknownKeys.length > 0) {
    return res.status(400).json({
      status: 'ERROR',
      message: `unsupported reservation patch fields: ${unknownKeys.join(', ')}`
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT * FROM reservations WHERE id = $1 FOR UPDATE', [reservationId]);
    if (!hasRows(current)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'reservation not found' });
    }

    const existing = current.rows[0];
    const bookingRes = await client.query('SELECT property_id FROM bookings WHERE id = $1', [existing.booking_id]);
    const reservationPropertyId = bookingRes.rows[0]?.property_id ?? null;

    const callerPropIdRaw = req.body?.property_id ?? req.query?.property_id;
    if (callerPropIdRaw !== undefined && callerPropIdRaw !== null && String(callerPropIdRaw).trim() !== '') {
      const callerPropertyId = Number(callerPropIdRaw);
      if (reservationPropertyId != null && callerPropertyId !== Number(reservationPropertyId)) {
        await client.query('ROLLBACK');
        return res.status(403).json({ status: 'ERROR', code: 'PROPERTY_MISMATCH', message: `reservation does not belong to property ${callerPropertyId}` });
      }
    }
    const guestName = Object.prototype.hasOwnProperty.call(payload, 'guest_name') ? payload.guest_name : existing.guest_name;
    const guestPhone = Object.prototype.hasOwnProperty.call(payload, 'guest_phone') ? payload.guest_phone : existing.guest_phone;
    const guestSegmentValue = Object.prototype.hasOwnProperty.call(payload, 'guest_segment') ? payload.guest_segment : existing.guest_segment;
    const guestSegment = ['Reguler', 'Group', 'Corporate'].includes(String(guestSegmentValue || 'Reguler'))
      ? String(guestSegmentValue || 'Reguler')
      : String(existing.guest_segment || 'Reguler');
    const hasFinancialPatchFields = [
      'subtotal_amount',
      'total_price',
      'discount_amount',
      'discount_percent',
      'amount_paid',
      'payment_status'
    ].some((key) => Object.prototype.hasOwnProperty.call(payload, key));

    let billingSummary: {
      totalAfterDiscount: number;
      discount: number;
      discountPercent: number;
      amountPaid: number;
      remainingBalance: number;
      paymentStatus: string;
    };
    let paymentStatus: string;

    let preservedAppliedDeposit = Number(existing.applied_deposit ?? 0);
    if (hasFinancialPatchFields) {
      const baseSubtotal = Number(
        Object.prototype.hasOwnProperty.call(payload, 'subtotal_amount')
         ? payload.subtotal_amount
         : Object.prototype.hasOwnProperty.call(payload, 'total_price')
           ? payload.total_price
           : existing.subtotal_amount ?? existing.total_price ?? 0
      );
      const discountAmount = Number(
        Object.prototype.hasOwnProperty.call(payload, 'discount_amount') ? payload.discount_amount : existing.discount_amount ?? 0
      );
      const discountPercent = Number(
        Object.prototype.hasOwnProperty.call(payload, 'discount_percent') ? payload.discount_percent : existing.discount_percent ?? 0
      );
      const amountPaid = Number(
        Object.prototype.hasOwnProperty.call(payload, 'amount_paid') ? payload.amount_paid : existing.amount_paid ?? 0
      );
      const totalPrice = Number(
        Object.prototype.hasOwnProperty.call(payload, 'total_price') ? payload.total_price : baseSubtotal
      );
      billingSummary = computeBillingSummary(totalPrice, discountAmount, discountPercent, amountPaid);
      paymentStatus = Object.prototype.hasOwnProperty.call(payload, 'payment_status')
        ? payload.payment_status
        : billingSummary.paymentStatus;
    } else {
      // Metadata-only PATCH (e.g. guest_phone, guest_name, ktp_path):
      // Never re-run computeBillingSummary on existing.total_price (which is already
      // net of discounts and would double-subtract existing.discount_amount).
      // Always synchronize with canonical reservation financials.
      const effectivePropId = Number(reservationPropertyId || existing.property_id || 1);
      const canonicalFin = await calculateReservationFinancials(client, reservationId, effectivePropId);
      preservedAppliedDeposit = canonicalFin.applied_deposit;
      billingSummary = {
        totalAfterDiscount: canonicalFin.total_price,
        discount: Number(existing.discount_amount ?? 0),
        discountPercent: Number(existing.discount_percent ?? 0),
        amountPaid: canonicalFin.amount_paid,
        remainingBalance: canonicalFin.remaining_balance,
        paymentStatus: canonicalFin.payment_status
      };
      paymentStatus = canonicalFin.payment_status;
    }
    const ktpPath = Object.prototype.hasOwnProperty.call(payload, 'ktp_path') ? payload.ktp_path : existing.ktp_path;
    const buktiBayarPath = Object.prototype.hasOwnProperty.call(payload, 'bukti_bayar_path')
      ? payload.bukti_bayar_path
      : existing.bukti_bayar_path;
    const bookingTypeValue = Object.prototype.hasOwnProperty.call(payload, 'booking_type')
      ? payload.booking_type
      : existing.booking_type;
    const bookingSource = String(bookingTypeValue || 'walkin').toLowerCase() === 'ota' ? 'OTA' : 'WALKIN';
    const identityNumber = Object.prototype.hasOwnProperty.call(payload, 'identity_number')
      ? payload.identity_number
      : existing.identity_number;
    const hasValidIdentity = Object.prototype.hasOwnProperty.call(payload, 'has_valid_identity')
      ? Boolean(payload.has_valid_identity)
      : (Boolean(ktpPath || identityNumber) || Boolean(existing.has_valid_identity));

    const updated = await client.query(
      `UPDATE reservations
      SET guest_name = $1,
          guest_phone = $2,
          guest_segment = $3,
          total_price = $4,
          payment_status = $5,
          discount_amount = $6,
          discount_percent = $7,
          amount_paid = $8,
          remaining_balance = $9,
          ktp_path = $10,
          bukti_bayar_path = $11,
          booking_type = $12,
          identity_number = $13,
          has_valid_identity = $14,
          applied_deposit = $15
      WHERE id = $16
      RETURNING *`,
      [
       guestName,
       guestPhone,
       guestSegment,
       billingSummary.totalAfterDiscount,
       paymentStatus,
       billingSummary.discount,
       billingSummary.discountPercent,
       billingSummary.amountPaid,
       billingSummary.remainingBalance,
       ktpPath,
       buktiBayarPath,
       bookingSource,
       identityNumber,
       hasValidIdentity,
       preservedAppliedDeposit,
       reservationId
      ]
    );

    // Sync primary staying guest phone & name to canonical guests table if edited
    const hasIncomingPhone = Object.prototype.hasOwnProperty.call(payload, 'guest_phone');
    const hasIncomingName = Object.prototype.hasOwnProperty.call(payload, 'guest_name');
    if (hasIncomingPhone || hasIncomingName) {
      await syncPrimaryGuestFromReservation(client, reservationId, {
        guestPhone: hasIncomingPhone ? payload.guest_phone : null,
        guestName: hasIncomingName ? payload.guest_name : null,
        propertyId: reservationPropertyId,
        relationSource: 'CANONICAL_PATCH'
      });
    }

    const beforeDto = withReservationHotelDates(existing);
    const afterDto = withReservationHotelDates(updated.rows[0]);
    const patchActor = resolveAuditActorName(req);
    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        'PMS',
        'UPDATE',
        'RESERVATION',
        reservationId,
        JSON.stringify({
          ...afterDto,
          before: beforeDto,
          after: afterDto,
          ...(patchActor ? { actor: patchActor, actor_name_snapshot: patchActor } : {})
        }),
        req.headers['x-correlation-id'] || null,
        reservationPropertyId
      ]
    );

    await client.query('COMMIT');
    broadcastEvent('ReservationUpdated', {
      reservation_id: reservationId,
      room_id: updated.rows[0].room_id,
      guest_name: guestName,
      timestamp: new Date().toISOString()
    }, reservationPropertyId);

    const canonicalDto = await getCanonicalReservationDto(pool, reservationId);
    res.json({ status: 'SUCCESS', data: canonicalDto || afterDto });
  } catch (err: any) {
    await client.query('ROLLBACK');
    if (isRoomOverlapViolation(err)) {
      return sendRoomOverlapConflict(res);
    }
    const message = String(err?.message || err);
    if (err?.statusCode) {
      return res.status(Number(err.statusCode)).json({
        status: 'ERROR',
        code: err.code || 'RESERVATION_PATCH_ERROR',
        message
      });
    }
    if (
      message.includes('availability row missing') ||
      message.includes('capacity exhausted') ||
      message.includes('reserved_qty underflow') ||
      message.includes('room not found')
    ) {
      return res.status(409).json({ status: 'ERROR', message });
    }
    res.status(500).json({ status: 'ERROR', message });
  } finally {
    client.release();
  }
});

// GET /api/reservations/:id/edit-availability - server-authoritative selector projection
app.get('/api/reservations/:id/edit-availability', requireAuth, async (req: any, res: any) => {
  try {
    const reservationId = Number(req.params.id);
    const propertyId = Number(req.query.property_id);
    const checkIn = String(req.query.check_in || '');
    const checkOut = String(req.query.check_out || '');
    const stayType = String(req.query.stay_type || 'OVERNIGHT').toUpperCase() as 'OVERNIGHT' | 'DAY_USE' | 'TRANSIT';
    const allowCheckedIn = req.query.allow_checked_in === '1' || req.query.allow_checked_in === 'true';
    const availability = await getReservationEditAvailability(pool, reservationId, propertyId, checkIn, checkOut, stayType, allowCheckedIn);
    return res.json({ status: 'OK', data: availability });
  } catch (err: any) {
    return res.status(err?.statusCode || 400).json({
      status: 'ERROR', code: err?.code, message: err?.message || 'Gagal memuat ketersediaan kamar untuk edit reservasi.'
    });
  }
});

// POST /api/reservations/:id/reprice-preview — read-only BOOKED canonical rate correction
app.post('/api/reservations/:id/reprice-preview', requireAuth, async (req: any, res: any) => {
  try {
    const reservationId = Number(req.params.id);
    if (!Number.isInteger(reservationId) || reservationId <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'ID reservasi tidak valid' });
    }
    const propertyId = Number(req.body?.property_id ?? req.query?.property_id);
    const preview = await previewBookedReservationReprice(pool, reservationId, {
      property_id: propertyId,
      rate_plan_id: req.body?.rate_plan_id !== undefined ? req.body.rate_plan_id : undefined
    });
    return res.json({ status: 'SUCCESS', data: preview });
  } catch (err: any) {
    const statusCode = err?.statusCode || 400;
    return res.status(statusCode).json({ status: 'ERROR', code: err.code, message: err.message || 'Gagal menghitung pratinjau koreksi tarif' });
  }
});

// POST /api/reservations/:id/reprice — BOOKED in-place canonical rate correction (no payment)
app.post('/api/reservations/:id/reprice', requireAuth, async (req: any, res: any) => {
  try {
    const reservationId = Number(req.params.id);
    if (!Number.isInteger(reservationId) || reservationId <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'ID reservasi tidak valid' });
    }
    const propertyId = Number(req.body?.property_id);
    const actor = req.user?.username || req.user?.name || 'PMS';
    const result = await executeBookedReservationReprice(pool, reservationId, {
      property_id: propertyId,
      rate_plan_id: req.body?.rate_plan_id !== undefined ? req.body.rate_plan_id : undefined,
      reason: req.body?.reason,
      actor
    });
    broadcastEvent('ReservationUpdated', {
      reservation_id: reservationId,
      room_id: result.reservation.room_id,
      guest_name: result.reservation.guest_name,
      timestamp: new Date().toISOString()
    }, propertyId);
    return res.json({
      status: 'SUCCESS',
      data: {
        reservation: withReservationHotelDates(result.reservation),
        preview: result.preview
      }
    });
  } catch (err: any) {
    const statusCode = err instanceof BookedRepriceError ? err.statusCode : (err?.statusCode || 400);
    return res.status(statusCode).json({ status: 'ERROR', code: err.code, message: err.message || 'Gagal mengkoreksi tarif reservasi' });
  }
});

// POST /api/reservations/:id/edit-preview
app.post('/api/reservations/:id/edit-preview', async (req: any, res: any) => {
  try {
    const reservationId = Number(req.params.id);
    if (!Number.isFinite(reservationId) || reservationId <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'ID reservasi tidak valid' });
    }

    const preview = await previewReservationEdit(pool, reservationId, req.body || {});
    res.json({ status: 'SUCCESS', data: preview });
  } catch (err: any) {
    const statusCode = err?.statusCode || 400;
    res.status(statusCode).json({ status: 'ERROR', code: err.code, message: err.message || 'Gagal menghitung pratinjau edit reservasi' });
  }
});

// POST & PUT /api/reservations/:id/edit
const handleReservationEdit = async (req: any, res: any) => {
  try {
    const reservationId = Number(req.params.id);
    if (!Number.isFinite(reservationId) || reservationId <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'ID reservasi tidak valid' });
    }

    const actor = resolveAuditActorName(req, req.body?.actor) || 'USER';
    const updated = await executeReservationEdit(pool, reservationId, req.body || {}, actor);

    broadcastEvent('ReservationUpdated', {
      reservation_id: reservationId,
      room_id: updated.room_id,
      guest_name: updated.guest_name,
      timestamp: new Date().toISOString()
    }, Number(updated.property_id));

    res.json({ status: 'SUCCESS', data: withReservationHotelDates(updated) });
  } catch (err: any) {
    if (isRoomOverlapViolation(err)) {
      return sendRoomOverlapConflict(res);
    }
    const statusCode = err?.statusCode || 400;
    const message = String(err?.message || err);
    res.status(statusCode).json({ status: 'ERROR', code: err.code, message });
  }
};

app.post('/api/reservations/:id/edit', requireAuth, handleReservationEdit);
app.put('/api/reservations/:id/edit', requireAuth, handleReservationEdit);

// POST /api/reservations/:id/edit-with-payment — atomic edit + difference payment
app.post('/api/reservations/:id/edit-with-payment', requireAuth, handlePaymentUpload, async (req: any, res: any) => {
  try {
    const reservationId = Number(req.params.id);
    if (!Number.isFinite(reservationId) || reservationId <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'ID reservasi tidak valid' });
    }

    const idempotencyKey = String(req.headers['idempotency-key'] || '').trim();
    if (!idempotencyKey) {
      return res.status(400).json({
        status: 'ERROR', code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key wajib dikirim untuk menyimpan edit reservasi.'
      });
    }

    const nullableId = (value: unknown): number | null | undefined => {
      if (value === undefined) return undefined;
      if (value === null || String(value).trim() === '') return null;
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        const err: any = new Error('ID referensi tidak valid');
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
      }
      return parsed;
    };
    const body = req.body || {};
    const requestedPropertyId = Number(body.property_id);
    if (!Number.isInteger(requestedPropertyId) || requestedPropertyId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id tidak valid' });
    }
    const payload = {
      ...body,
      property_id: requestedPropertyId,
      room_type_id: nullableId(body.room_type_id) ?? undefined,
      room_id: nullableId(body.room_id),
      rate_plan_id: nullableId(body.rate_plan_id),
      adults: body.adults === undefined ? undefined : Number(body.adults),
      children: body.children === undefined ? undefined : Number(body.children),
      payment_amount: body.payment_amount === undefined || String(body.payment_amount).trim() === '' ? undefined : Number(body.payment_amount),
      amount_tendered: body.amount_tendered === undefined || String(body.amount_tendered).trim() === '' ? undefined : Number(body.amount_tendered),
      keep_current_price: body.keep_current_price === true || body.keep_current_price === 'true',
      // RE-F01: explicitly pass the preserve-rate-plan flag so the service
      // knows the operator did not explicitly pick a different rate plan.
      preserve_rate_plan: body.preserve_rate_plan === true || body.preserve_rate_plan === 'true',
      allow_checked_in: body.allow_checked_in === true || body.allow_checked_in === 'true',
      ota_source_id: body.ota_source_id === undefined ? undefined : nullableId(body.ota_source_id),
      is_manual_override: body.is_manual_override === undefined ? undefined : (body.is_manual_override === true || body.is_manual_override === 'true'),
      manual_override_price: body.manual_override_price === undefined || String(body.manual_override_price).trim() === '' ? undefined : Number(body.manual_override_price),
      manual_override_reason: body.manual_override_reason === undefined ? undefined : String(body.manual_override_reason),
      discount_type: body.discount_type === undefined ? undefined : String(body.discount_type),
      discount_value: body.discount_value === undefined || String(body.discount_value).trim() === '' ? undefined : Number(body.discount_value),
      discount_amount: body.discount_amount === undefined || String(body.discount_amount).trim() === '' ? undefined : Number(body.discount_amount),
      discount_reason: body.discount_reason === undefined ? undefined : String(body.discount_reason),
      booking_source: body.booking_source === undefined ? undefined : String(body.booking_source),
      payment_responsibility: body.payment_responsibility === undefined ? undefined : String(body.payment_responsibility),
      expected_new_total: body.expected_new_total === undefined ? undefined : Number(body.expected_new_total),
      guest_id: nullableId(body.guest_id),
      booker_guest_id: nullableId(body.booker_guest_id),
      idempotency_key: idempotencyKey
    };
    const actor = resolveAuditActorName(req, body.actor) || 'USER';
    const file = req.file ? {
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      originalname: req.file.originalname,
      size: req.file.size
    } : null;

    const result = await executeReservationEditWithPayment(pool, reservationId, payload, file, actor);

    broadcastEvent('ReservationUpdated', {
      reservation_id: reservationId,
      room_id: result.reservation.room_id,
      guest_name: result.reservation.guest_name,
      timestamp: new Date().toISOString()
    }, requestedPropertyId);

    res.json({
      status: 'SUCCESS',
      data: {
        reservation: withReservationHotelDates(result.reservation),
        payment: result.payment,
        evidence: result.evidence,
        price_difference: result.price_difference,
        old_total_price: result.old_total_price,
        new_total_price: result.new_total_price,
        effective_settlement: result.effective_settlement,
        new_remaining_before_payment: result.new_remaining_before_payment,
        payment_required: result.payment_required
      }
    });
  } catch (err: any) {
    if (isRoomOverlapViolation(err)) {
      return sendRoomOverlapConflict(res);
    }
    const statusCode = err?.statusCode || 400;
    const message = String(err?.message || err);
    const resp: any = { status: 'ERROR', code: err.code, message };
    if (err.details) resp.details = err.details;
    res.status(statusCode).json(resp);
  }
});

app.post('/api/reservations/:id/cancel', async (req, res) => {
  const reservationId = Number(req.params.id);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid reservation id' });
  }
  const client = await pool.connect();

  try {
    const propertyId = assertPropertyId(req.body);
    await assertPropertyExists(pool, propertyId);
    await assertReservationBelongsToProperty(pool, reservationId, propertyId);

    await client.query('BEGIN');
    const reservationLookup = await client.query(
      'SELECT id, booking_id FROM reservations WHERE id = $1',
      [reservationId]
    );
    if (!hasRows(reservationLookup)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'reservation not found' });
    }

    const bookingId = Number(reservationLookup.rows[0].booking_id || 0);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'reservation is not linked to a booking' });
    }

    const bookingResult = await client.query(
      'SELECT * FROM bookings WHERE id = $1 FOR UPDATE',
      [bookingId]
    );
    if (!hasRows(bookingResult)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'booking not found' });
    }

    const childrenResult = await client.query(
      `SELECT *
       FROM reservations
       WHERE booking_id = $1
       ORDER BY stay_sequence, id
       FOR UPDATE`,
      [bookingId]
    );
    const lockedChildren = childrenResult.rows;
    const targetIndex = lockedChildren.findIndex((row: any) => Number(row.id) === reservationId);
    if (targetIndex < 0) {
      throw new Error(`CANCELLATION_INTEGRITY_ERROR: reservation ${reservationId} does not belong to booking ${bookingId}`);
    }

    const booking = bookingResult.rows[0];
    const current = lockedChildren[targetIndex];
    const currentStatus = String(current.status || '').toUpperCase();
    if (currentStatus === 'CHECKED_IN') {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'checked-in reservation cannot be cancelled; use checkout flow' });
    }
    if (currentStatus === 'CHECKED_OUT') {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'checked-out reservation cannot be cancelled' });
    }
    if (currentStatus !== 'BOOKED' && currentStatus !== 'CANCELLED') {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: `reservation status ${currentStatus || 'UNKNOWN'} is not cancellable in this phase` });
    }

    const alreadyCancelled = currentStatus === 'CANCELLED';
    let cancelledReservation = current;
    let inventoryPlan: Awaited<ReturnType<typeof planReservationCancellationInventory>> | null = null;
    if (!alreadyCancelled) {
      inventoryPlan = await planReservationCancellationInventory(client, current, booking, { lockRows: true });
      if (!inventoryPlan.eligible) {
        throw new Error(`INVENTORY_INTEGRITY_ERROR: ${inventoryPlan.reason}`);
      }
      await applyCancellationInventoryPlan(client, inventoryPlan);

      const updated = await client.query(
        `UPDATE reservations
          SET status = 'CANCELLED', stay_status = 'CANCELLED', cancelled_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND status = 'BOOKED'
          RETURNING *`,
        [reservationId]
      );
      if (updated.rowCount !== 1) {
        throw new Error(`CANCELLATION_INTEGRITY_ERROR: reservation ${reservationId} was not updated`);
      }
      cancelledReservation = updated.rows[0];
      lockedChildren[targetIndex] = cancelledReservation;

      const cancelResActor = resolveAuditActorName(req);
      await restoreAllReservationEffectsOnCancelOrVoid({
        client,
        propertyId,
        reservationId,
        actorUserId: (req?.user as any)?.id || null,
        actorName: cancelResActor || 'Staff',
      });
      await client.query(
        `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        ['PMS', 'CANCEL', 'RESERVATION', reservationId, JSON.stringify({ ...withReservationHotelDates(cancelledReservation), ...(cancelResActor ? { actor: cancelResActor, actor_name_snapshot: cancelResActor } : {}) }), req.headers['x-correlation-id'] || null, propertyId]
      );

      const legacyAudit = buildLegacyPreLedgerCancellationAudit(inventoryPlan, currentStatus, 'CANCELLED');
      if (legacyAudit) {
        await client.query(
          `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            'PMS',
            'LEGACY_PRE_LEDGER_CANCELLATION',
            'RESERVATION',
            reservationId,
            JSON.stringify(legacyAudit),
            req.headers['x-correlation-id'] || null,
            propertyId
          ]
        );
      }
    }

    const bookingStatusBefore = String(booking.booking_status || '').toUpperCase();
    const childSummary = buildBookingChildStatusSummary(lockedChildren);
    const derivedBookingStatus = deriveBookingLifecycleStatus(bookingStatusBefore, childSummary);
    let bookingTransition: { status: string; booking: any; payload: any } | null = null;
    if (derivedBookingStatus !== bookingStatusBefore) {
      const updatedBooking = await client.query(
        `UPDATE bookings
         SET booking_status = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [derivedBookingStatus, bookingId]
      );
      if (updatedBooking.rowCount !== 1) {
        throw new Error(`CANCELLATION_INTEGRITY_ERROR: booking ${bookingId} was not reconciled`);
      }

      const bookingAuditPayload = derivedBookingStatus === 'COMPLETED'
        ? buildBookingCompletionAuditPayload(
            updatedBooking.rows[0],
            bookingStatusBefore || 'ACTIVE',
            derivedBookingStatus,
            childSummary,
            reservationId
          )
        : {
            booking_id: bookingId,
            bid: booking.bid,
            previous_status: bookingStatusBefore,
            new_status: derivedBookingStatus,
            child_status_summary: childSummary,
            trigger_reservation_id: reservationId
          };

      bookingTransition = {
        status: derivedBookingStatus,
        booking: updatedBooking.rows[0],
        payload: bookingAuditPayload
      };
      await client.query(
        `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          'PMS',
          derivedBookingStatus === 'CANCELLED' ? 'CANCEL' : 'COMPLETE',
          'BOOKING',
          bookingId,
          JSON.stringify(bookingAuditPayload),
          req.headers['x-correlation-id'] || null,
          propertyId
        ]
      );
    }

    await client.query('COMMIT');
    if (!alreadyCancelled) {
      broadcastEvent('ReservationCancelled', {
        reservation_id: reservationId,
        room_id: current.room_id,
        guest_name: current.guest_name,
        timestamp: new Date().toISOString()
      }, propertyId);
    }
    if (bookingTransition?.status === 'COMPLETED') {
      broadcastEvent('BookingCompleted', {
        booking_id: bookingTransition.booking.id,
        bid: bookingTransition.booking.bid,
        trigger_reservation_id: reservationId,
        timestamp: new Date().toISOString()
      }, propertyId);
    }

    res.json({
      status: 'SUCCESS',
      data: withReservationHotelDates(cancelledReservation),
      ...(alreadyCancelled ? { message: 'reservation already cancelled' } : {}),
      meta: {
        inventory_release_mode: inventoryPlan?.mode || 'NONE_ALREADY_CANCELLED',
        legacy_no_ledger_dates: inventoryPlan?.legacyNoLedgerDates || []
      }
    });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ status: 'ERROR', code: err.code, message: err.message });
    }
    const message = String(err?.message || err);
    if (
      message.includes('INVENTORY_INTEGRITY_ERROR') ||
      message.includes('CANCELLATION_INTEGRITY_ERROR')
    ) {
      return res.status(409).json({ status: 'ERROR', message });
    }
    res.status(500).json({ status: 'ERROR', message });
  } finally {
    client.release();
  }
});

app.post('/api/reservations/:id/no-show', async (req: any, res: any) => {
  const reservationId = Number(req.params.id);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid reservation id' });
  }
  try {
    const propertyId = assertPropertyId(req.body);
    await assertPropertyExists(pool, propertyId);
    await assertReservationBelongsToProperty(pool, reservationId, propertyId);

    const actorName = resolveAuditActorName(req) || req.body?.actor_name || 'Front Office';
    const actorUserId = (req?.user as any)?.id || null;

    const result = await markReservationNoShow(pool, {
      propertyId,
      reservationId,
      penaltyMode: req.body?.penalty_mode,
      penaltyAmount: req.body?.penalty_amount,
      paymentMethod: req.body?.payment_method,
      reason: req.body?.reason,
      actorUserId,
      actorName,
      correlationId: (req.headers['x-correlation-id'] as string) || null,
    });

    if (!result.alreadyNoShow) {
      broadcastEvent(
        'ReservationCancelled',
        {
          reservation_id: reservationId,
          room_id: result.reservation.room_id,
          guest_name: result.reservation.guest_name,
          stay_status: 'NO_SHOW',
          timestamp: new Date().toISOString(),
        },
        propertyId
      );
    }
    if (result.bookingTransition?.status === 'COMPLETED') {
      broadcastEvent(
        'BookingCompleted',
        {
          booking_id: result.bookingTransition.booking.id,
          bid: result.bookingTransition.booking.bid,
          trigger_reservation_id: reservationId,
          timestamp: new Date().toISOString(),
        },
        propertyId
      );
    }

    return res.json({
      status: 'SUCCESS',
      data: result.reservation,
      ...(result.alreadyNoShow ? { message: 'reservation already marked no-show' } : {}),
      meta: {
        inventory_release_mode: result.inventoryPlanMode,
        legacy_no_ledger_dates: result.legacyNoLedgerDates,
        penalty_transaction: result.penaltyTransaction,
        deposit_deducted_amount: result.depositDeductedAmount,
      },
    });
  } catch (err: any) {
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ status: 'ERROR', code: err.code, message: err.message });
    }
    const message = String(err?.message || err);
    if (
      message.includes('INVENTORY_INTEGRITY_ERROR') ||
      message.includes('CANCELLATION_INTEGRITY_ERROR')
    ) {
      return res.status(409).json({ status: 'ERROR', message });
    }
    return res.status(500).json({ status: 'ERROR', message });
  }
});

app.post('/api/bookings', requireAuth, quickBookingEvidenceUpload.single('payment_evidence'), async (req, res) => {
  // ── CA-F04: parse + validate BEFORE any cache lookup ───────────────────────
  // Plain-object guard: req.body must be a plain object, not null/array/scalar.
  if (req.body === null || req.body === undefined || typeof req.body !== 'object' || Array.isArray(req.body) || (Object.getPrototypeOf(req.body) !== null && Object.getPrototypeOf(req.body) !== Object.prototype)) {
    return res.status(400).json({ status: 'ERROR', message: 'Request body must be a JSON object' });
  }
  let payload: any;
  try {
    // CA-F04: booking_payload, when present, MUST be a valid JSON string;
    // a non-string booking_payload is a 400, not a silent fallback.
    if (Object.prototype.hasOwnProperty.call(req.body, 'booking_payload')) {
      if (typeof req.body.booking_payload !== 'string') {
        return res.status(400).json({ status: 'ERROR', message: 'booking_payload must be a JSON string when present' });
      }
      payload = JSON.parse(req.body.booking_payload);
    } else {
      payload = req.body;
    }
  } catch (_e) {
    return res.status(400).json({ status: 'ERROR', message: 'Invalid booking_payload: malformed JSON' });
  }
  // CA-F04: parsed payload must be a plain object
  if (payload === null || payload === undefined || typeof payload !== 'object' || Array.isArray(payload) || (Object.getPrototypeOf(payload) !== null && Object.getPrototypeOf(payload) !== Object.prototype)) {
    return res.status(400).json({ status: 'ERROR', message: 'booking payload must be a JSON object' });
  }

  const reservations = payload.reservations;
  if (!Array.isArray(reservations) || reservations.length < 1) {
    return res.status(400).json({ status: 'ERROR', message: 'reservations must be a non-empty array' });
  }

  // CA-F04: property_id — positive safe integer, accept number or numeric string.
  // Reject boolean, array, object, non-numeric strings.
  const propertyIdRaw = payload.property_id;
  let propertyId: number;
  if (typeof propertyIdRaw === 'number') {
    propertyId = propertyIdRaw;
  } else if (typeof propertyIdRaw === 'string' && propertyIdRaw.trim() !== '') {
    const parsed = Number(propertyIdRaw);
    if (!Number.isFinite(parsed)) {
      return res.status(400).json({ status: 'ERROR', message: 'property_id is required and must be a positive integer' });
    }
    propertyId = parsed;
  } else {
    return res.status(400).json({ status: 'ERROR', message: 'property_id is required and must be a positive integer' });
  }
  if (!Number.isInteger(propertyId) || propertyId <= 0 || propertyId > Number.MAX_SAFE_INTEGER) {
    return res.status(400).json({ status: 'ERROR', message: 'property_id is required and must be a positive integer' });
  }

  // ── Property scope authorization ────────────────────────────────────────────
  try {
    await assertPropertyScope(req, propertyId);
  } catch (scopeErr: any) {
    const status = Number(scopeErr?.statusCode || 403);
    const responseObj: Record<string, any> = { status: responseStatusTextForCode(status), message: scopeErr?.message || 'Property access denied' };
    if (scopeErr?.code) responseObj.code = scopeErr.code;
    return res.status(status).json(responseObj);
  }

  // ── Detect explicit payment mode (Unit 3B) ─────────────────────────────────
  const rawPaymentMode = payload.payment_mode;
  const hasExplicitPaymentMode = rawPaymentMode !== undefined && rawPaymentMode !== null && rawPaymentMode !== '';

  // ── Explicit mode: bypass ALL global/scoped cache, no persistIdempotencyResult ──
  if (hasExplicitPaymentMode) {
    // ── C: prepare server-side explicit context ──────────────────────────────
    let explicitCtx: ExplicitBookingCreateContext;
    try {
      const bookingSource = normalizeBookingSourceValue(payload.booking_source);
      const collectionCtx = deriveBookingCollectionContext(
        bookingSource, payload.booking_channel, payload.ota_source_id, payload.payment_responsibility
      );
      const idempotencyHeaderKey = req?.headers
        ? (req.headers['idempotency-key'] ?? req.headers['Idempotency-Key'] ?? null)
        : null;
      explicitCtx = prepareExplicitBookingCreateContext({
        payload,
        propertyId,
        headerKey: idempotencyHeaderKey,
        bodyKey: payload.request_key,
        upload: req.file ? { buffer: req.file.buffer, mimetype: req.file.mimetype, originalname: req.file.originalname || 'upload', size: req.file.size } : null,
        channelType: collectionCtx.channelType,
        paymentResponsibility: collectionCtx.paymentResponsibility,
      });
    } catch (ctxErr: any) {
      // Unknown mode, missing key, property mismatch, OTA_COLLECT non-OTA, etc.
      const statusCode = Number(ctxErr?.statusCode || 400);
      const respObj: any = { status: responseStatusTextForCode(statusCode), message: String(ctxErr?.message || ctxErr) };
      if (ctxErr?.code) respObj.code = ctxErr.code;
      return res.status(statusCode).json(respObj);
    }

    // ── C: early replay read on a read-only client ──────────────────────────
    let earlyReplay: { kind: 'replay'; response: { responseStatus: number; responseBody: Record<string, unknown> }; bookingId: number } | null = null;
    try {
      const readClient = await pool.connect();
      try {
        earlyReplay = await readBookingCreateEndpointReplay(readClient, explicitCtx);
      } finally {
        readClient.release();
      }
    } catch (readErr: any) {
      // PENDING / mismatch / readiness / unrelated DB error: all are accepted errors
      const statusCode = Number(readErr?.statusCode || 500);
      const respObj: any = { status: responseStatusTextForCode(statusCode), message: String(readErr?.message || readErr) };
      if (readErr?.code) respObj.code = readErr.code;
      return res.status(statusCode).json(respObj);
    }

    // Early FINAL hit: send stored response, no canonical/rules/availability/writer
    if (earlyReplay && earlyReplay.kind === 'replay') {
      return res.status(earlyReplay.response.responseStatus).json(earlyReplay.response.responseBody);
    }

    // Only a truly absent early read proceeds; PENDING is an error above.
    try {
      const outcome = await createCanonicalBooking(req, payload, reservations, {
        requirePropertyId: true,
        explicitContext: explicitCtx,
      });

      if (outcome.kind === 'replay') {
        // Race loser: no broadcast, no writers; send stored snapshot
        return res.status(outcome.response.responseStatus).json(outcome.response.responseBody);
      }

      // Fresh: broadcast events after COMMIT, then send the stored snapshot
      const canonicalResult = outcome.result;
      try {
        broadcastEvent('BookingCreated', {
          booking_id: canonicalResult.booking.id,
          bid: canonicalResult.booking.bid,
          booking_status: canonicalResult.booking.booking_status,
          reservation_count: canonicalResult.reservations.length,
          correlation_id: canonicalResult.correlationId,
          timestamp: new Date().toISOString()
        }, canonicalResult.booking.property_id);
        for (const reservation of canonicalResult.reservations) {
          broadcastEvent('ReservationCreated', {
            reservation_id: reservation.id,
            reservation_number: reservation.booking_number,
            bid: reservation.bid,
            booking_id: reservation.booking_id,
            status: reservation.status || 'TENTATIVE',
            guest: { name: reservation.guest_name, phone: reservation.guest_phone },
            room_id: reservation.room_id,
            check_in: reservation.check_in,
            check_out: reservation.check_out,
            correlation_id: canonicalResult.correlationId,
            timestamp: new Date().toISOString()
          }, canonicalResult.booking.property_id);
        }
      } catch (broadcastError) {
        console.error('Failed to broadcast booking create events', broadcastError);
      }
      return res.status(outcome.response.responseStatus).json(outcome.response.responseBody);
    } catch (err: any) {
      if (res.headersSent) {
        console.error('[booking-create] response failed after headers sent; FINAL retained', err);
        return;
      }
      if (isRoomOverlapViolation(err)) {
        return sendRoomOverlapConflict(res);
      }
      const message = String(err?.message || err);
      const statusCode = Number(err?.statusCode || (message.includes('INVENTORY_INTEGRITY_ERROR') || message.includes('availability row missing') || message.includes('capacity exhausted') || message.includes('duplicate room usage') ? 409 : 500));
      const responseObj: any = { status: responseStatusTextForCode(statusCode), message };
      if (err?.code) responseObj.code = err.code;
      if (err?.missing_fields || err?.missing) {
        responseObj.missing_fields = err.missing_fields || err.missing;
        responseObj.missing = err.missing || err.missing_fields;
      }
      return res.status(statusCode).json(responseObj);
    }
  }

  // Trusted request context; no client override and no recomputation after writes.
  let legacyCacheKey: string | null;
  let legacyFingerprint: string;
  const rawLegacyHeader = req.headers['idempotency-key'] ?? req.headers['Idempotency-Key'] ?? null;
  try {
    legacyCacheKey = buildLegacyBookingCacheKey(propertyId, rawLegacyHeader);
    legacyFingerprint = legacyCacheKey === null ? '' : buildScopedBookingPayloadFingerprint(
      payload, req.file ? req.file.buffer : null, req.file?.mimetype
    );
  } catch (contextError: any) {
    return res.status(400).json({ status: 'ERROR', code: contextError?.code, message: contextError?.message || 'Invalid booking cache input' });
  }

  // CA-F01: claim gate — atomic placeholder BEFORE the writer.
  // Legacy path with a scoped key: claim, then only the claim owner calls the writer.
  let claimOwner = false; // only a successful atomic INSERT grants ownership
  let legacyOwnerToken: string | undefined;
  if (legacyCacheKey !== null) {
    // CA-F01: scoped legacy cache lookup (read-only check before claiming)
    try {
      const scopedResult = await bookingScopedLegacyCacheLookup(pool, legacyCacheKey, legacyFingerprint, rawLegacyHeader as string);
      if (scopedResult.status === 'hit') {
        res.setHeader('X-Idempotency', 'HIT');
        return res.status(scopedResult.statusCode || 200).json(scopedResult.body);
      }
      if (scopedResult.status === 'conflict') {
        return res.status(409).json({ status: 'FAILED', message: 'Idempotency key conflict: different request payload' });
      }
      if (scopedResult.status === 'unscoped_legacy') {
        // CA-F03: active unscoped row without trusted binding → 409, no writer
        return res.status(409).json({ status: 'FAILED', message: 'Legacy unscoped idempotency key in use; request cannot be processed under the scoped cache' });
      }
      // 'in_progress' → controlled in-progress response, NOT a second writer
      if (scopedResult.status === 'in_progress') {
        return res.status(202).json({ status: 'IN_PROGRESS', message: 'Booking creation in progress for this idempotency key; retry with the same key' });
      }
      // 'none' → no existing row; proceed to claim
    } catch (_cacheErr) {
      // CA-F01: cache read error → clear error response, NO writer call
      console.error('[booking-legacy-cache] lookup error', _cacheErr);
      return res.status(500).json({ status: 'ERROR', message: 'Idempotency cache read failed; request not processed' });
    }

    // CA-F01: atomic placeholder claim BEFORE createCanonicalBooking
    try {
      const claimResult = await bookingScopedLegacyCacheClaim(pool, legacyCacheKey, legacyFingerprint);
      if (claimResult.claimed) {
        claimOwner = true;
        legacyOwnerToken = claimResult.ownerToken;
      } else {
        // Lost the race: read the winner's row
        const wRow = claimResult.row;
        if (!wRow || (wRow.expires_at && new Date(wRow.expires_at) < new Date())) {
          return res.status(503).json({ status: 'ERROR', message: 'Idempotency claim cannot be confirmed; retry with the same key' });
        }
        if (wRow.request_hash !== legacyFingerprint) {
          return res.status(409).json({ status: 'FAILED', message: 'Idempotency key conflict: different request payload' });
        }
        if (wRow && wRow.response_body) {
          let parsed: any;
          try { parsed = JSON.parse(wRow.response_body); } catch { parsed = wRow.response_body; }
          res.setHeader('X-Idempotency', 'HIT');
          return res.status(wRow.status_code || 200).json(parsed);
        }
        // PENDING, no response yet → in-progress
        return res.status(202).json({ status: 'IN_PROGRESS', message: 'Booking creation in progress for this idempotency key; retry with the same key' });
      }
    } catch (_claimErr) {
      // CA-F01: claim error → clear error response, NO writer call
      console.error('[booking-legacy-cache] claim error', _claimErr);
      return res.status(500).json({ status: 'ERROR', message: 'Idempotency claim failed; request not processed' });
    }
  }

  // ── Legacy writer (only the claim owner or no-key path reaches here) ───────
  let legacyWriterReturned = false;
  try {
    const result = await createCanonicalBooking(req, payload, reservations, { requirePropertyId: true });
    legacyWriterReturned = true;
    const responseObj = {
      status: 'SUCCESS',
      data: {
        booking_id: result.booking.id,
        bid: result.booking.bid,
        booking_status: result.booking.booking_status,
        property_id: result.booking.property_id,
        guest_name: result.booking.guest_name_snapshot,
        guest_phone: result.booking.guest_phone_snapshot,
        guest_id: (result as any).booking?.guest_id || (result as any).created_guest_ids?.[0] || null,
        created_guest_ids: (result as any).created_guest_ids || [],
        booking_source: result.booking.booking_source,
        channel: result.booking.channel,
        currency_code: result.booking.currency_code,
        reservations: result.reservations
      },
      correlation_id: result.correlationId
    };

    try {
      broadcastEvent('BookingCreated', {
        booking_id: result.booking.id,
        bid: result.booking.bid,
        booking_status: result.booking.booking_status,
        reservation_count: result.reservations.length,
        correlation_id: result.correlationId,
        timestamp: new Date().toISOString()
      }, result.booking.property_id);
      for (const reservation of result.reservations) {
        broadcastEvent('ReservationCreated', {
          reservation_id: reservation.id,
          reservation_number: reservation.booking_number,
          bid: reservation.bid,
          booking_id: reservation.booking_id,
          status: reservation.status || 'TENTATIVE',
          guest: { name: reservation.guest_name, phone: reservation.guest_phone },
          room_id: reservation.room_id,
          check_in: reservation.check_in,
          check_out: reservation.check_out,
          correlation_id: result.correlationId,
          timestamp: new Date().toISOString()
        }, result.booking.property_id);
      }
    } catch (broadcastError) {
      console.error('Failed to broadcast booking create events', broadcastError);
    }

    // CA-F02: persist with the SAME file descriptor used at claim time
    if (claimOwner && legacyCacheKey !== null) {
      await bookingScopedLegacyCachePersist(pool, legacyCacheKey, legacyFingerprint, legacyOwnerToken!, 201, responseObj)
        .catch((e: any) => {
          // CA-F01: booking committed but cache persist failed → log, keep PENDING, do NOT re-run writer
          console.error('[booking-legacy-cache] persist failed after writer (PENDING state retained)', e);
        });
    }
    return res.status(201).json(responseObj);
  } catch (err: any) {
    if (isRoomOverlapViolation(err)) {
      return sendRoomOverlapConflict(res);
    }

    const message = String(err?.message || err);
    const statusCode = Number(err?.statusCode || (message.includes('INVENTORY_INTEGRITY_ERROR') || message.includes('availability row missing') || message.includes('capacity exhausted') || message.includes('duplicate room usage') ? 409 : 500));
    const responseObj: any = { status: responseStatusTextForCode(statusCode), message };
    if (err?.code) responseObj.code = err.code;
    if (err?.missing_fields || err?.missing) {
      responseObj.missing_fields = err.missing_fields || err.missing;
      responseObj.missing = err.missing || err.missing_fields;
    }
    // A transport/post-COMMIT/unknown failure must not turn a possibly committed
    // booking into a cached failure. Only an ordinary pre-return 4xx is finalized.
    if (!legacyWriterReturned && statusCode >= 400 && statusCode < 500 && claimOwner && legacyCacheKey !== null) {
      await bookingScopedLegacyCachePersist(pool, legacyCacheKey, legacyFingerprint, legacyOwnerToken!, statusCode, responseObj)
        .catch((e: any) => console.error('[booking-legacy-cache] error-persist failed; PENDING retained', e));
    }
    return res.status(statusCode).json(responseObj);
  }
});

// POST Reservation (integrated with availability lock)
app.post('/api/reservations', async (req, res) => {
  try {
    const result = await createReservationRecord(req, req.body || {});
    const responseObj = {
      status: result.status,
      data: result.data,
      lock_expires_at: result.lock_expires_at
    };
    try {
      broadcastEvent('ReservationCreated', {
        reservation_id: result.data.id,
        reservation_number: result.data.booking_number,
        bid: result.data.bid,
        booking_id: result.data.booking_id,
        status: result.data.status || 'TENTATIVE',
        guest: { name: result.data.guest_name, phone: result.data.guest_phone },
        room_id: result.data.room_id,
        check_in: result.data.check_in,
        check_out: result.data.check_out,
        correlation_id: result.canonical.correlationId,
        timestamp: new Date().toISOString()
      }, result.property_id);
    } catch (broadcastError) {
      console.error('Failed to broadcast ReservationCreated', broadcastError);
    }

    await persistIdempotencyResult(req, res, 201, responseObj);
    return res.status(201).json(responseObj);
  } catch (err: any) {
    if (isRoomOverlapViolation(err)) {
      await persistIdempotencyResult(req, res, 409, ROOM_OVERLAP_RESPONSE);
      return sendRoomOverlapConflict(res);
    }

    const message = String(err?.message || err);
    const statusCode = Number(err?.statusCode || (message.includes('INVENTORY_INTEGRITY_ERROR') || message.includes('availability row missing') || message.includes('capacity exhausted') || message.includes('duplicate room usage') || message.includes('room not found') ? 409 : 500));
    const responseObj = { status: responseStatusTextForCode(statusCode), message };
    await persistIdempotencyResult(req, res, statusCode, responseObj);
    return res.status(statusCode).json(responseObj);
  }
});

app.post('/api/reservations/upload', requireAuth, upload.fields([
  { name: 'ktp_file', maxCount: 1 },
  { name: 'bukti_bayar_file', maxCount: 1 }
]), async (req, res) => {
  const files = (req as any).files || {};
  let ktpPath = req.body?.ktp_path || null;
  const ktpFile = files.ktp_file?.[0];
  if (ktpFile?.path && fs.existsSync(ktpFile.path)) {
    try {
      const propertyId = await resolveAuthoritativeIdentityPropertyId(pool, (req as any).user, req.body?.property_id);
      const persisted = await persistIdentityDocument({
        propertyId,
        buffer: fs.readFileSync(ktpFile.path),
        mimeType: ktpFile.mimetype || 'image/jpeg',
        originalFilename: ktpFile.originalname || ktpFile.filename,
        size: ktpFile.size
      });
      await createPendingIdentityDocumentUpload(pool, {
        propertyId,
        uploadedByUserId: Number((req as any).user.id),
        persistResult: persisted
      });
      ktpPath = persisted.apiPath;
      fs.unlink(ktpFile.path, () => {});
    } catch (persistErr) {
      console.error('[reservations/upload] Failed to persist private KTP:', persistErr);
      return res.status((persistErr as any)?.statusCode || 400).json({
        status: 'ERROR',
        code: (persistErr as any)?.code || 'IDENTITY_UPLOAD_FAILED',
        message: (persistErr as any)?.message || 'Gagal menyimpan dokumen identitas.'
      });
    }
  }
  const payload = {
    ...(req.body || {}),
    guest_segment: req.body?.guest_segment || 'Reguler',
    ktp_path: ktpPath,
    bukti_bayar_path: files.bukti_bayar_file?.[0]?.filename ? `/uploads/${files.bukti_bayar_file[0].filename}` : req.body?.bukti_bayar_path || null
  };

  try {
    const result = await createReservationRecord(req, payload);
    const responseObj = {
      status: result.status,
      data: result.data,
      lock_expires_at: result.lock_expires_at
    };
    try {
      broadcastEvent('ReservationCreated', {
        reservation_id: result.data.id,
        reservation_number: result.data.booking_number,
        bid: result.data.bid,
        booking_id: result.data.booking_id,
        status: result.data.status || 'TENTATIVE',
        guest: { name: result.data.guest_name, phone: result.data.guest_phone },
        room_id: result.data.room_id,
        check_in: result.data.check_in,
        check_out: result.data.check_out,
        correlation_id: result.canonical.correlationId,
        timestamp: new Date().toISOString()
      }, result.property_id);
    } catch (broadcastError) {
      console.error('Failed to broadcast ReservationCreated', broadcastError);
    }

    await persistIdempotencyResult(req, res, 201, responseObj);
    return res.status(201).json(responseObj);
  } catch (err: any) {
    if (isRoomOverlapViolation(err)) {
      await persistIdempotencyResult(req, res, 409, ROOM_OVERLAP_RESPONSE);
      return sendRoomOverlapConflict(res);
    }

    const message = String(err?.message || err);
    const statusCode = Number(err?.statusCode || (message.includes('INVENTORY_INTEGRITY_ERROR') || message.includes('availability row missing') || message.includes('capacity exhausted') || message.includes('duplicate room usage') || message.includes('room not found') ? 409 : 500));
    const responseObj = { status: statusCode >= 500 ? 'ERROR' : 'FAILED', message };
    await persistIdempotencyResult(req, res, statusCode, responseObj);
    return res.status(statusCode).json(responseObj);
  }
});

// GET availability by canonical room type, with explicit NULL-ID legacy mode.
app.get('/api/availability', async (req, res) => {
  const propertyIdRaw = req.query.property_id;
  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }
  const propCheck = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
  if ((propCheck.rowCount ?? 0) === 0) {
    return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
  }

  const roomTypeIdRaw = req.query.room_type_id;
  const roomTypeName = String(req.query.room_type || '').trim();
  const legacyCompatible = String(req.query.legacy_compatible || '').toLowerCase() === 'true';
  const defaultStart = hotelDateFromInstant(new Date());
  const start = normalizeHotelDate(req.query.start || defaultStart);
  const end = normalizeHotelDate(req.query.end || addHotelDays(defaultStart, 7));
  if (!start || !end || start >= end) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid hotel date range' });
  }

  try {
    if (roomTypeIdRaw !== undefined && String(roomTypeIdRaw).trim() !== '') {
      const roomTypeId = Number(roomTypeIdRaw);
      if (!Number.isInteger(roomTypeId) || roomTypeId <= 0) {
        return res.status(400).json({ status: 'ERROR', message: 'invalid room_type_id' });
      }
      const typeRow = await pool.query('SELECT id, property_id FROM room_types WHERE id = $1', [roomTypeId]);
      if (typeRow.rowCount !== 1) {
        return res.status(409).json({ status: 'ERROR', code: 'ROOM_TYPE_NOT_FOUND', message: `room_type_id ${roomTypeId} not found` });
      }
      if (Number(typeRow.rows[0].property_id) !== propertyId) {
        return res.status(403).json({ status: 'ERROR', code: 'PROPERTY_MISMATCH', message: `room_type_id ${roomTypeId} does not belong to property ${propertyId}` });
      }
      const result = await pool.query(
        `SELECT ad.date, ad.total_rooms, ad.reserved_qty,
                (ad.total_rooms - ad.reserved_qty) AS sellable,
                ad.room_type_id, ad.room_type
         FROM availability_dates ad
         WHERE ad.room_type_id = $1
           AND ad.date >= $2::date AND ad.date < $3::date
         ORDER BY ad.date`,
        [roomTypeId, start, end]
      );
      const rows = result.rows.map((row: any) => ({ ...row, date: hotelDateKey(row.date) }));
      const returnedDates = new Set(rows.map((row: any) => row.date));
      const missingDates = enumerateHotelDates(start, end).filter(date => !returnedDates.has(date));
      if (missingDates.length > 0) {
        return res.status(409).json({
          status: 'ERROR',
          code: 'CANONICAL_AVAILABILITY_MISSING',
          message: `canonical availability is missing for room_type_id ${roomTypeId}`,
          missing_dates: missingDates,
          data: rows
        });
      }
      return res.json({ status: 'OK', identity_mode: 'CANONICAL', data: rows });
    }

    if (!legacyCompatible) {
      return res.status(400).json({
        status: 'ERROR',
        code: 'CANONICAL_ROOM_TYPE_REQUIRED',
        message: 'room_type_id is required unless legacy_compatible=true'
      });
    }
    if (!roomTypeName) {
      return res.status(400).json({ status: 'ERROR', message: 'room_type is required in legacy-compatible mode' });
    }
    const typeRow = await pool.query('SELECT id FROM room_types WHERE name = $1 AND property_id = $2', [roomTypeName, propertyId]);
    if (typeRow.rowCount === 0) {
      return res.status(403).json({ status: 'ERROR', code: 'PROPERTY_MISMATCH', message: `room_type "${roomTypeName}" does not belong to property ${propertyId}` });
    }
    const result = await pool.query(
      `SELECT ad.date, ad.total_rooms, ad.reserved_qty,
              (ad.total_rooms - ad.reserved_qty) AS sellable,
              ad.room_type_id, ad.room_type
       FROM availability_dates ad
       WHERE ad.room_type_id IS NULL AND ad.room_type = $1
         AND ad.date >= $2::date AND ad.date < $3::date
       ORDER BY ad.date`,
      [roomTypeName, start, end]
    );
    return res.json({
      status: 'OK',
      identity_mode: 'LEGACY_NULL_ID',
      data: result.rows.map((row: any) => ({ ...row, date: hotelDateKey(row.date) }))
    });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.get('/api/rooms', async (req, res) => {
  try {
    const propertyIdRaw = req.query.property_id;
    if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
    }
    const propertyId = Number(propertyIdRaw);
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
    }
    const propCheck = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    const conditions: string[] = [`r.property_id = $1`];
    const params: any[] = [propertyId];
    if (req.query.room_type_id !== undefined) {
      const typeId = Number(req.query.room_type_id);
      if (!Number.isInteger(typeId) || typeId <= 0) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid room_type_id filter' });
      }
      params.push(typeId);
      conditions.push(`r.room_type_id = $${params.length}`);
    }
    if (req.query.is_active !== undefined) {
      params.push(String(req.query.is_active).toLowerCase() === 'true');
      conditions.push(`COALESCE(r.is_active, TRUE) = $${params.length}`);
    }
    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    // RM-1D: additive operational detail for the Room Master UI (floor,
    // notes, canonical type label, active reservation load). Existing
    // columns and aliases are unchanged; legacy consumers keep working.
    const rooms = await pool.query(`
      SELECT r.id, r.room_number, COALESCE(rt.name, r.name, 'Standard Room') AS name,
             r.room_type_id, rt.code AS room_type_code,
             rt.name AS room_type_name,
             COALESCE(r.name, rt.name) AS legacy_name, r.status,
             COALESCE(r.is_active, TRUE) AS is_active,
             r.floor, r.notes,
             COALESCE(ar.active_reservations, 0) AS active_reservation_count,
             cur_block.block_type AS operational_block_type,
             cur_block.active_block_id AS operational_block_id,
             cur_block.reason AS operational_block_reason
      FROM rooms r
      LEFT JOIN room_types rt ON rt.id = r.room_type_id
      LEFT JOIN (
        SELECT res.room_id, COUNT(*)::int AS active_reservations
        FROM reservations res
        WHERE res.status IN ('BOOKED', 'CHECKED_IN')
        GROUP BY res.room_id
      ) ar ON ar.room_id = r.id
      LEFT JOIN (
        SELECT room_id, block_type, reason, id AS active_block_id
        FROM room_operational_blocks
        WHERE property_id = $1
          AND status = 'ACTIVE'
          AND start_date <= ((NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Jakarta')::date
          AND end_date > ((NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Jakarta')::date
      ) cur_block ON cur_block.room_id = r.id
      ${whereClause}
      ORDER BY r.room_number
    `, params);
    res.json({ status: 'OK', data: rooms.rows });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

// Housekeeping domain routes are mounted via createHousekeepingRouter (HK-OPS-1)


app.get('/api/maintenance/tasks', async (req, res) => {
  try {
    const propertyId = parsePropertyId(req.query.property_id, 'property_id');
    await assertPropertyExists(pool, propertyId);
    const tasks = await pool.query(
      'SELECT * FROM maintenance_tasks WHERE property_id = $1 ORDER BY due_at ASC NULLS LAST, created_at DESC',
      [propertyId]
    );
    res.json({ status: 'OK', data: tasks.rows });
  } catch (err: any) {
    const sc = err.statusCode || 500;
    res.status(sc).json({ status: 'ERROR', code: err.code || 'INTERNAL', message: err.message });
  }
});

app.post('/api/maintenance/tasks', async (req, res) => {
  const propertyId = parsePropertyId(req.body.property_id, 'property_id');
  const { room_number, issue_type, priority, status, assignee, notes, due_at } = req.body;

  try {
    await assertPropertyExists(pool, propertyId);

    if (room_number) {
      const roomCheck = await pool.query(
        'SELECT id FROM rooms WHERE room_number = $1 AND property_id = $2',
        [room_number, propertyId]
      );
      if (!hasRows(roomCheck)) {
        return res.status(400).json({ status: 'ERROR', code: 'ROOM_NOT_IN_PROPERTY', message: `room_number "${room_number}" not found in property ${propertyId}` });
      }
    }

    const result = await pool.query(
      `INSERT INTO maintenance_tasks (property_id, room_number, issue_type, priority, status, assignee, notes, due_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [propertyId, room_number || null, issue_type || 'GENERAL', priority || 'MEDIUM', status || 'OPEN', assignee || null, notes || null, due_at || null]
    );

    res.status(201).json({ status: 'SUCCESS', data: result.rows[0] });
  } catch (err: any) {
    const sc = err.statusCode || 500;
    res.status(sc).json({ status: 'ERROR', code: err.code || 'INTERNAL', message: err.message });
  }
});

app.patch('/api/maintenance/tasks/:id/status', async (req, res) => {
  const taskId = Number(req.params.id);
  const propertyId = parsePropertyId(req.body.property_id, 'property_id');
  const { status } = req.body;

  try {
    await assertPropertyExists(pool, propertyId);

    const existing = await pool.query('SELECT * FROM maintenance_tasks WHERE id = $1', [taskId]);
    if (!hasRows(existing)) {
      return res.status(404).json({ status: 'ERROR', code: 'NOT_FOUND', message: 'task not found' });
    }
    if (existing.rows[0].property_id !== propertyId) {
      return res.status(403).json({ status: 'ERROR', code: 'PROPERTY_MISMATCH', message: 'task does not belong to this property' });
    }

    const result = await pool.query(
      'UPDATE maintenance_tasks SET status = $1 WHERE id = $2 RETURNING *',
      [status || 'OPEN', taskId]
    );

    res.json({ status: 'SUCCESS', data: result.rows[0] });
  } catch (err: any) {
    const sc = err.statusCode || 500;
    res.status(sc).json({ status: 'ERROR', code: err.code || 'INTERNAL', message: err.message });
  }
});

app.get('/api/pos/menu', async (req, res) => {
  try {
    const propertyIdRaw = req.query.property_id;
    if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
    }
    const propertyId = Number(propertyIdRaw);
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
    }

    // Scope check BEFORE any property read: reject out-of-scope or nonexistent
    // property ids early so the client never learns about data it cannot access.
    await assertPropertyScope(req, propertyId);

    const propCheck = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    // Status filter: 'active' (default, preserves existing POS callers),
    // 'inactive', or 'all'. Invalid values fall back to 'active'.
    const statusFilterRaw = String(req.query.status || '').trim().toLowerCase();
    const statusFilter = statusFilterRaw === 'inactive' || statusFilterRaw === 'all' ? statusFilterRaw : 'active';

    const scopeRaw = req.query.scope !== undefined ? String(req.query.scope).trim().toLowerCase() : '';
    if (scopeRaw !== '' && scopeRaw !== 'pos' && scopeRaw !== 'master') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid scope parameter (use pos or master)' });
    }
    const isMasterScope = scopeRaw === 'master';

    const includeInternalRaw = req.query.include_internal !== undefined ? String(req.query.include_internal).trim().toLowerCase() : '';
    const includeInternal = includeInternalRaw === 'true' || includeInternalRaw === '1';

    const sellableRaw = req.query.sellable !== undefined ? String(req.query.sellable).trim().toLowerCase() : '';
    if (sellableRaw !== '' && sellableRaw !== 'true' && sellableRaw !== 'false' && sellableRaw !== 'all') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid sellable parameter (use true, false, or all)' });
    }

    const parsedProductType = parseProductTypeQueryFilter(req.query.product_type);
    if (!parsedProductType.ok) {
      return res.status(400).json({ status: 'ERROR', code: parsedProductType.code, message: parsedProductType.message });
    }
    const productTypeFilter = parsedProductType.filter;

    // Akses seluruh master (scope=master, produk nonaktif/all, produk internal, atau filter tipe produk)
    // wajib memiliki permission Master Produk (view); izin POS saja hanya boleh membaca katalog kasir aktif.
    const requiresMasterProductPermission =
      isMasterScope ||
      includeInternal ||
      statusFilter !== 'active' ||
      sellableRaw === 'all' ||
      sellableRaw === 'false' ||
      productTypeFilter !== 'ALL';

    if (requiresMasterProductPermission && (req as any).user?.id) {
      const canViewMasterProduct = await hasAnyEffectivePermission(
        pool,
        propertyId,
        Number((req as any).user.id),
        ['Master Produk', 'Inventori', 'POS', 'Laporan'],
        'view'
      );
      if (!canViewMasterProduct) {
        return res.status(403).json({
          status: 'ERROR',
          code: 'FORBIDDEN',
          message: "Akses ditolak. Akun Anda tidak memiliki hak akses VIEW pada 'Master Produk'.",
        });
      }
    }

    const sellableFilter: 'true' | 'false' | 'all' =
      sellableRaw === 'true' || sellableRaw === 'false' || sellableRaw === 'all'
        ? sellableRaw
        : isMasterScope || includeInternal || statusFilter !== 'active'
          ? 'all'
          : 'true';

    const categories = await pool.query('SELECT * FROM pos_menu_categories WHERE property_id = $1 ORDER BY id', [propertyId]);

    const whereConditions: string[] = ['mi.property_id = $1', 'COALESCE(mi.is_deleted, FALSE) = FALSE'];
    const itemParams: any[] = [propertyId];

    if (statusFilter === 'active') {
      whereConditions.push('mi.is_active = TRUE');
    } else if (statusFilter === 'inactive') {
      whereConditions.push('mi.is_active = FALSE');
    }

    if (sellableFilter === 'true') {
      whereConditions.push('COALESCE(mi.is_sellable_pos, TRUE) = TRUE');
      whereConditions.push('mi.price IS NOT NULL');
    } else if (sellableFilter === 'false') {
      whereConditions.push('COALESCE(mi.is_sellable_pos, TRUE) = FALSE');
    }

    if (productTypeFilter === 'UNSET') {
      whereConditions.push('mi.product_type IS NULL');
    } else if (productTypeFilter !== 'ALL') {
      itemParams.push(productTypeFilter);
      whereConditions.push(`mi.product_type = $${itemParams.length}`);
    }

    const itemsQuery = `
      SELECT mi.*, pmc.name AS category_name, pmc.product_type AS category_product_type
      FROM pos_menu_items mi
      LEFT JOIN pos_menu_categories pmc ON pmc.id = mi.category_id
      WHERE ${whereConditions.join(' AND ')}
      ORDER BY mi.id
    `;
    const items = await pool.query(itemsQuery, itemParams);
    const pkgMapRes = await fetchPropertyPackagingsByItem(pool, propertyId);
    const propertyCanonicalUnits = await getPropertyCanonicalUnits(pool, propertyId);
    const formattedItems = items.rows.map((row: any) => {
      const itemIdNum = Number(row.id);
      const itemPackagings = pkgMapRes.byItemId.get(itemIdNum) || [];
      return formatPosMenuItemRow({
        ...row,
        is_base_unit_locked: false,
        packaging_conversions: itemPackagings,
      });
    });

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      status: 'OK',
      data: {
        categories: categories.rows,
        items: formattedItems,
        status_filter: statusFilter,
        sellable_filter: sellableFilter,
        product_type_filter: productTypeFilter,
        canonical_units: propertyCanonicalUnits,
      },
    });
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({
      status: 'ERROR',
      code: err.code || 'INTERNAL_ERROR',
      message: statusCode === 500 ? 'Internal server error' : err.message
    });
  }
});

app.post('/api/pos/menu/items', createPosMenuItemCreateHandler({ pool, assertPropertyScope }));
app.post('/api/pos/menu/items/bulk-import', createPosMenuItemsBulkImportHandler({ pool, assertPropertyScope }));
app.post('/api/pos/menu/items/bulk-delete', createPosMenuItemsBulkDeleteHandler({ pool, assertPropertyScope }));
app.get('/api/pos/custom-units', createCustomUnitsGetHandler({ pool, assertPropertyScope }));
app.put('/api/pos/custom-units', createCustomUnitsSaveHandler({ pool, assertPropertyScope }));

app.delete('/api/pos/menu/items/:id', createPosMenuItemDeactivateHandler({ pool, assertPropertyScope }));

// ── Master Produk: PATCH item (edit fields, active toggle) ──────────────────
app.patch('/api/pos/menu/items/:id', createPosMenuItemPatchHandler({ pool, assertPropertyScope }));

const productPhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PRODUCT_PHOTO_BYTES },
});

const handleProductPhotoUpload = (req: any, res: any, next: any) => {
  productPhotoUpload.single('photo')(req, res, (err: any) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          status: 'ERROR',
          code: 'PRODUCT_PHOTO_TOO_LARGE',
          message: 'Ukuran foto produk maksimal 2 MB.',
        });
      }
      return res.status(400).json({
        status: 'ERROR',
        code: 'INVALID_PRODUCT_PHOTO',
        message: err.message || 'Gagal memproses unggahan foto produk.',
      });
    }
    next();
  });
};

const canViewMasterProductForPhoto = async (req: any, propertyId: number): Promise<boolean> => {
  if (!req.user?.id) return false;
  if (await isPlatformSuperAdmin(pool, Number(req.user.id))) return true;
  return hasAnyEffectivePermission(
    pool,
    propertyId,
    Number(req.user.id),
    ['Master Produk'],
    'view'
  );
};

app.get(
  '/api/pos/menu/items/:id/photo',
  createProductPhotoGetHandler({
    pool,
    assertPropertyScope,
    canViewMasterProduct: canViewMasterProductForPhoto,
  })
);
app.post(
  '/api/pos/menu/items/:id/photo',
  handleProductPhotoUpload,
  createProductPhotoUploadHandler({ pool, assertPropertyScope })
);
app.delete(
  '/api/pos/menu/items/:id/photo',
  createProductPhotoDeleteHandler({ pool, assertPropertyScope })
);

// ── Master Produk: Kemasan Produk & Lokasi Stok (MP-03C) ────────────────────
app.get('/api/pos/menu/items/:id/packagings', createProductPackagingListHandler({ pool, assertPropertyScope }));
app.post('/api/pos/menu/items/:id/packagings', createProductPackagingCreateHandler({ pool, assertPropertyScope }));
app.patch('/api/pos/menu/items/:id/packagings/:packagingId', createProductPackagingPatchHandler({ pool, assertPropertyScope }));

app.get('/api/pos/stock-locations/room-candidates', createStockLocationRoomCandidatesHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock-locations', createStockLocationListHandler({ pool, assertPropertyScope }));
app.post('/api/pos/stock-locations', createStockLocationCreateHandler({ pool, assertPropertyScope }));
app.patch('/api/pos/stock-locations/:id', createStockLocationPatchHandler({ pool, assertPropertyScope }));

// ── Master Produk: Manajemen Stok & Saldo Awal (MP-04B) ──────────────────────
app.post('/api/pos/stock/opening-balance', createStockOpeningBalanceHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/balances', createStockBalancesHandler({ pool, assertPropertyScope }));
app.delete('/api/pos/stock/balances', createRemoveZeroStockBalanceHandler({ pool, assertPropertyScope }));
app.patch('/api/pos/stock/balances/sublocation', createUpdateStockSublocationHandler({ pool, assertPropertyScope }));
app.post('/api/pos/stock/purchase-receipt', createPurchaseReceiptHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/purchase-receipts', createPurchaseReceiptsQueryHandler({ pool, assertPropertyScope }));
app.post('/api/pos/stock/adjustments', createStockAdjustmentHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/adjustments', createStockAdjustmentsQueryHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/adjustment-reasons', createStockAdjustmentReasonsGetHandler({ pool, assertPropertyScope }));
app.put('/api/pos/stock/adjustment-reasons', createStockAdjustmentReasonsSaveHandler({ pool, assertPropertyScope }));
app.post('/api/pos/stock/opname', createStockOpnameHandler({ pool, assertPropertyScope }));
app.post('/api/pos/stock/opnames', createStockOpnameHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/opname', createStockOpnamesQueryHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/opnames', createStockOpnamesQueryHandler({ pool, assertPropertyScope }));
app.post('/api/pos/stock/transfers', createStockTransferHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/transfers', createStockTransfersQueryHandler({ pool, assertPropertyScope }));

// ── Master Produk: Laporan Mutasi Stok, Kartu Stok & Valuasi Persediaan (MP-04B B-5) ──
app.get('/api/pos/inventory/stock-ledger', createStockLedgerHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/stock-ledger', createStockLedgerHandler({ pool, assertPropertyScope }));
app.get('/api/pos/inventory/stock-movements-global', createGlobalStockMovementsHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/movements-global', createGlobalStockMovementsHandler({ pool, assertPropertyScope }));
app.get('/api/pos/inventory/valuation-report', createInventoryValuationHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/valuation-report', createInventoryValuationHandler({ pool, assertPropertyScope }));
app.get('/api/pos/inventory/opname-variance-report', createOpnameVarianceHandler({ pool, assertPropertyScope }));
app.get('/api/pos/stock/opname-variance-report', createOpnameVarianceHandler({ pool, assertPropertyScope }));

// ── Master Resep & Bill of Materials (BOM) Bahan Baku POS (MP-04C) ──────────
app.get('/api/pos/uoms', createPosProductUomsHandler({ pool, assertPropertyScope }));
app.get('/api/pos/raw-materials', createRawMaterialsListHandler({ pool, assertPropertyScope }));
app.get('/api/pos/products/:id/recipe', createProductRecipeGetHandler({ pool, assertPropertyScope }));
app.post('/api/pos/products/:id/recipe', createProductRecipeSaveHandler({ pool, assertPropertyScope }));
app.patch('/api/pos/products/:id/recipe/toggle', createProductRecipeToggleHandler({ pool, assertPropertyScope }));
app.get('/api/pos/menu/items/:id/recipe', createProductRecipeGetHandler({ pool, assertPropertyScope }));
app.post('/api/pos/menu/items/:id/recipe', createProductRecipeSaveHandler({ pool, assertPropertyScope }));
app.patch('/api/pos/menu/items/:id/recipe/toggle', createProductRecipeToggleHandler({ pool, assertPropertyScope }));
app.delete('/api/pos/recipes/:recipeId', createProductRecipeDeleteHandler({ pool, assertPropertyScope }));

// ── Purchase Order & Goods Receipt (GRN) Bahan Baku POS (MP-04D) ────────────
app.get('/api/pos/suppliers', createPosSuppliersListHandler({ pool, assertPropertyScope }));
app.post('/api/pos/suppliers', createPosSupplierCreateHandler({ pool, assertPropertyScope }));
app.get('/api/pos/suppliers/:id', createPosSupplierGetHandler({ pool, assertPropertyScope }));
app.put('/api/pos/suppliers/:id', createPosSupplierUpdateHandler({ pool, assertPropertyScope }));
app.delete('/api/pos/suppliers/:id', createPosSupplierDeleteHandler({ pool, assertPropertyScope }));

app.get('/api/pos/purchase-orders', createPosPurchaseOrdersListHandler({ pool, assertPropertyScope }));
app.post('/api/pos/purchase-orders', createPosPurchaseOrderCreateHandler({ pool, assertPropertyScope }));
app.get('/api/pos/purchase-orders/:id', createPosPurchaseOrderGetHandler({ pool, assertPropertyScope }));
app.put('/api/pos/purchase-orders/:id', createPosPurchaseOrderUpdateHandler({ pool, assertPropertyScope }));
app.patch('/api/pos/purchase-orders/:id/status', createPosPurchaseOrderStatusHandler({ pool, assertPropertyScope }));
app.post('/api/pos/purchase-orders/:id/handover', createPosPurchaseOrderHandoverHandler({ pool, assertPropertyScope }));

app.get('/api/pos/requisitions', createPosRequisitionsListHandler({ pool, assertPropertyScope }));
app.post('/api/pos/requisitions', createPosRequisitionCreateHandler({ pool, assertPropertyScope }));
app.put('/api/pos/requisitions/:id', createPosRequisitionUpdateHandler({ pool, assertPropertyScope }));
app.post('/api/pos/requisitions/:id/action', createPosRequisitionActionHandler({ pool, assertPropertyScope }));

app.get('/api/pos/assets', createPosAssetsListHandler({ pool, assertPropertyScope }));

app.get('/api/pos/goods-receipts', createPosGoodsReceiptsListHandler({ pool, assertPropertyScope }));
app.post('/api/pos/goods-receipts', createPosGoodsReceiptCreateHandler({ pool, assertPropertyScope }));
app.get('/api/pos/goods-receipts/from-po/:poId', createPosPurchaseOrderReceivablePreviewHandler({ pool, assertPropertyScope }));
app.get('/api/pos/goods-receipts/from-purchase/:transactionId', createPosPurchaseTransactionReceivablePreviewHandler({ pool, assertPropertyScope }));
app.get('/api/pos/goods-receipts/:id', createPosGoodsReceiptGetHandler({ pool, assertPropertyScope }));
app.post('/api/pos/goods-receipts/:id/post', createPosGoodsReceiptPostHandler({ pool, assertPropertyScope }));
app.put('/api/pos/goods-receipts/:id/draft', createPosGoodsReceiptDraftUpdateHandler({ pool, assertPropertyScope }));
app.post('/api/pos/goods-receipts/:id/cancel', createPosGoodsReceiptCancelHandler({ pool, assertPropertyScope }));

// ── MP-04E: Food Cost & Menu Engineering ─────────────────────────────────────
const foodCostHandlers = createFoodCostHandlers({ pool, assertPropertyScope });
app.get('/api/pos/products/:id/food-cost', foodCostHandlers.getProductFoodCostHandler);
app.get('/api/pos/reports/food-cost-overview', foodCostHandlers.getFoodCostOverviewHandler);
app.get('/api/pos/reports/menu-engineering', foodCostHandlers.getMenuEngineeringHandler);


// ── Master Produk: Category Management ───────────────────────────────────────

// POST /api/pos/menu/categories — create category
app.post('/api/pos/menu/categories', async (req, res) => {
  try {
    const { property_id, name, product_type } = req.body || {};
    if (!property_id) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
    }
    const propId = Number(property_id);
    if (!Number.isInteger(propId) || propId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
    }
    // name wajib string nonkosong (bukan object/array/boolean/null).
    if (typeof name !== 'string' || name.trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'name must be a non-empty string' });
    }
    const catName = name.trim();
    if (catName.length > 100) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'name must be at most 100 characters' });
    }
    let resolvedProductType: string = 'FINISHED_GOOD';
    if (product_type !== undefined && product_type !== null && String(product_type).trim() !== '') {
      const parsedPt = parseProductTypeInput(product_type);
      if (!parsedPt.ok) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: parsedPt.message || 'invalid product_type' });
      }
      resolvedProductType = parsedPt.value || 'FINISHED_GOOD';
    }
    await assertPropertyScope(req, propId);

    // Transaksi + lock: serialisasi concurrent create/rename via property row lock.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM properties WHERE id = $1 FOR UPDATE', [propId]);
      // Case-insensitive duplicate check per (property_id, product_type, LOWER(name)).
      const dupCheck = await client.query(
        `SELECT id, product_type
           FROM pos_menu_categories
          WHERE property_id = $1
            AND LOWER(name) = LOWER($2)
            AND COALESCE(product_type, 'FINISHED_GOOD') = $3`,
        [propId, catName, resolvedProductType]
      );
      if ((dupCheck.rowCount ?? 0) > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ status: 'ERROR', code: 'CATEGORY_DUPLICATE', message: 'Nama kategori sudah ada pada jenis produk ini' });
      }
      const result = await client.query(
        'INSERT INTO pos_menu_categories (property_id, name, product_type) VALUES ($1, $2, $3) RETURNING *',
        [propId, catName, resolvedProductType]
      );
      await client.query('COMMIT');
      res.status(201).json({ status: 'OK', data: result.rows[0] });
    } catch (err: any) {
      try { await client.query('ROLLBACK'); } catch { /* already aborted */ }
      throw err;
    } finally {
      client.release();
    }
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({
      status: 'ERROR',
      code: err.code || 'INTERNAL_ERROR',
      message: statusCode === 500 ? 'Internal server error' : err.message
    });
  }
});

// PUT /api/pos/menu/categories/:id — rename category
app.put('/api/pos/menu/categories/:id', async (req, res) => {
  try {
    const categoryId = Number(req.params.id);
    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid category id' });
    }
    const propertyIdRaw = req.query.property_id || req.body?.property_id;
    if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
    }
    const propertyId = Number(propertyIdRaw);
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
    }
    // name wajib string nonkosong.
    const nameRaw = (req.body || {}).name;
    if (typeof nameRaw !== 'string' || nameRaw.trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'name must be a non-empty string' });
    }
    const name = nameRaw.trim();
    if (name.length > 100) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'name must be at most 100 characters' });
    }
    const hasProductTypeKey = Object.prototype.hasOwnProperty.call(req.body || {}, 'product_type');
    let nextProductType: string | null = null;
    if (hasProductTypeKey) {
      const rawPt = (req.body || {}).product_type;
      if (rawPt !== null && rawPt !== undefined && String(rawPt).trim() !== '') {
        const parsedPt = parseProductTypeInput(rawPt);
        if (!parsedPt.ok) {
          return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: parsedPt.message || 'invalid product_type' });
        }
        nextProductType = parsedPt.value ?? null;
      }
    }
    await assertPropertyScope(req, propertyId);

    // Transaksi + lock: cek kategori + duplikat case-insensitive dalam satu transaksi.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Lock property row untuk serialisasi concurrent rename.
      await client.query('SELECT id FROM properties WHERE id = $1 FOR UPDATE', [propertyId]);
      const cat = await client.query(
        'SELECT id, product_type FROM pos_menu_categories WHERE id = $1 AND property_id = $2',
        [categoryId, propertyId]
      );
      if ((cat.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ status: 'ERROR', code: 'NOT_FOUND', message: 'category not found for this property' });
      }
      // Case-insensitive duplicate check excluding self.
      const dupCheck = await client.query(
        'SELECT id FROM pos_menu_categories WHERE property_id = $1 AND LOWER(name) = LOWER($2) AND id != $3',
        [propertyId, name, categoryId]
      );
      if ((dupCheck.rowCount ?? 0) > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ status: 'ERROR', code: 'CATEGORY_DUPLICATE', message: 'category name already exists for this property' });
      }
      const effectiveProductType = hasProductTypeKey ? nextProductType : cat.rows[0].product_type;
      const result = await client.query(
        'UPDATE pos_menu_categories SET name = $1, product_type = $2 WHERE id = $3 AND property_id = $4 RETURNING *',
        [name, effectiveProductType, categoryId, propertyId]
      );
      await client.query('COMMIT');
      res.json({ status: 'OK', data: result.rows[0] });
    } catch (err: any) {
      try { await client.query('ROLLBACK'); } catch { /* already aborted */ }
      throw err;
    } finally {
      client.release();
    }
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({
      status: 'ERROR',
      code: err.code || 'INTERNAL_ERROR',
      message: statusCode === 500 ? 'Internal server error' : err.message
    });
  }
});

// DELETE /api/pos/menu/categories/:id — delete category (409 if in use)
app.delete('/api/pos/menu/categories/:id', async (req, res) => {
  try {
    const categoryId = Number(req.params.id);
    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid category id' });
    }
    const propertyIdRaw = req.query.property_id || req.body?.property_id;
    if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
    }
    const propertyId = Number(propertyIdRaw);
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
    }
    await assertPropertyScope(req, propertyId);

    // Transaksi + lock: cek kategori, cek in-use (aktif MAUPUN nonaktif), dan hapus
    // semuanya dalam satu transaksi pada client yang sama — aman terhadap concurrent
    // assignment (SELECT ... FOR UPDATE pada category row; jika ada item yang
    // assign, tidak dihapus).
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Urutan lock konsisten: properti dulu, lalu baris kategori — sama dengan
      // handler CREATE item dan POST/PUT kategori, mencegah deadlock lintas-handler.
      await client.query('SELECT id FROM properties WHERE id = $1 FOR UPDATE', [propertyId]);
      // Lock category row: block concurrent assignment ke category ini.
      const cat = await client.query(
        'SELECT id FROM pos_menu_categories WHERE id = $1 AND property_id = $2 FOR UPDATE',
        [categoryId, propertyId]
      );
      if ((cat.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ status: 'ERROR', code: 'NOT_FOUND', message: 'category not found for this property' });
      }
      // Lepaskan relasi produk dari kategori ini agar penghapusan kategori langsung berhasil tanpa terkunci.
      await client.query(
        'UPDATE pos_menu_items SET category_id = NULL WHERE property_id = $1 AND category_id = $2',
        [propertyId, categoryId]
      );
      await client.query(
        'DELETE FROM pos_menu_categories WHERE id = $1 AND property_id = $2',
        [categoryId, propertyId]
      );
      await client.query('COMMIT');
      res.json({ status: 'OK', message: 'Category deleted' });
    } catch (err: any) {
      try { await client.query('ROLLBACK'); } catch { /* already aborted */ }
      // 23503 FK violation: ada item yang merujuk kategori ini (race/assignment concurrent)
      if (err.code === '23503') {
        return res.status(409).json({
          status: 'ERROR',
          code: 'CATEGORY_IN_USE',
          message: 'category is referenced by menu items and cannot be deleted'
        });
      }
      throw err;
    } finally {
      client.release();
    }
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({
      status: 'ERROR',
      code: err.code || 'INTERNAL_ERROR',
      message: statusCode === 500 ? 'Internal server error' : err.message
    });
  }
});

app.get('/api/pos/orders', async (req, res) => {
  try {
    const propertyIdRaw = req.query.property_id;
    if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
    }
    const propertyId = Number(propertyIdRaw);
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
    }

    // Property scope: user token properti harus cocok (kecuali super admin platform).
    // Dilebihkan SEBELUM query keberadaan properti agar token A → properti B
    // (ada maupun tidak ada) selalu 403 tanpa membocorkan data order.
    try {
      await assertPropertyScope(req, propertyId);
    } catch (scopeErr: any) {
      const sc = scopeErr?.statusCode ?? 403;
      return res.status(sc).json({
        status: 'ERROR',
        code: scopeErr?.code || 'PROPERTY_SCOPE_REQUIRED',
        message: scopeErr?.message || 'Tidak memiliki akses ke properti ini'
      });
    }

    const propCheck = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    // Opsional: filter per reservation_id + ownership check (reservasi milik properti).
    let reservationFilter: number | null = null;
    const reservationRaw = req.query.reservation_id;
    if (reservationRaw !== undefined && reservationRaw !== null && String(reservationRaw).trim() !== '') {
      reservationFilter = Number(reservationRaw);
      if (!Number.isInteger(reservationFilter) || reservationFilter <= 0) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation_id' });
      }
      // Validasi reservasi ada & milik properti yang diminta.
      const resOwn = await pool.query(
        'SELECT b.property_id FROM reservations r JOIN bookings b ON b.id = r.booking_id WHERE r.id = $1',
        [reservationFilter]
      );
      if ((resOwn.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', code: 'RESERVATION_NOT_FOUND', message: `reservation ${reservationFilter} not found` });
      }
      if (Number(resOwn.rows[0].property_id) !== propertyId) {
        return res.status(403).json({ status: 'ERROR', code: 'CROSS_PROPERTY_RESERVATION', message: 'reservation belongs to a different property' });
      }
    }

    // Auto-backfill any COMPLETED/PAID pos_orders that were confirmed via notification bell
    // without a transactions record (and never voided/deleted in transactions).
    try {
      const missingTxOrders = await pool.query(
        `SELECT po.id
           FROM pos_orders po
          WHERE po.property_id = $1
            AND UPPER(COALESCE(po.status, '')) IN ('COMPLETED', 'PAID')
            AND NOT EXISTS (
              SELECT 1 FROM transactions t
               WHERE t.property_id = po.property_id
                 AND t.deleted_at IS NULL
                 AND UPPER(COALESCE(t.transaction_status, 'POSTED')) NOT IN ('VOIDED', 'CANCELLED', 'REVERSED')
                 AND UPPER(COALESCE(t.source_type, '')) IN ('POS_ORDER', 'POS')
                 AND (t.source_id = po.id::text OR t.source_reference = po.order_number)
            )
          ORDER BY po.id DESC
          LIMIT 50`,
        [propertyId]
      );
      for (const mRow of missingTxOrders.rows) {
        await ensurePosOrderProjectedAndSettled(pool, {
          propertyId,
          posOrderId: Number(mRow.id),
          actorName: 'Petugas OAK Restaurant',
          paymentMethod: 'CASH',
        });
      }
    } catch {
      // non-fatal auto-backfill
    }

    const orderQuery = reservationFilter
      ? `
        SELECT po.*,
               b.bid AS booking_bid,
               COALESCE(agg.item_count, 0) AS item_count,
               COALESCE(agg.total_qty, 0) AS total_qty,
               COALESCE(ps_lat.payment_method, tx_lat.payment_method) AS payment_method,
               tx_lat.transaction_no AS transaction_no
        FROM pos_orders po
        LEFT JOIN reservations r ON r.id = po.reservation_id
        LEFT JOIN bookings b ON b.id = r.booking_id
        LEFT JOIN LATERAL (
          SELECT COUNT(poi.id) AS item_count,
                 COALESCE(SUM(poi.quantity), 0) AS total_qty
          FROM pos_order_items poi
          WHERE poi.order_id = po.id
        ) agg ON TRUE
        LEFT JOIN LATERAL (
          SELECT ps.payment_method
          FROM pos_settlements ps
          WHERE ps.pos_order_id = po.id AND ps.status = 'SUCCESS'
          ORDER BY ps.id DESC
          LIMIT 1
        ) ps_lat ON TRUE
        LEFT JOIN LATERAL (
          SELECT t.transaction_no, t.payment_method
          FROM transactions t
          WHERE t.property_id = po.property_id
            AND t.deleted_at IS NULL
            AND UPPER(COALESCE(t.source_type, '')) IN ('POS_ORDER', 'POS')
            AND t.source_id = po.id::text
          ORDER BY t.id DESC
          LIMIT 1
        ) tx_lat ON TRUE
        WHERE po.property_id = $1 AND po.reservation_id = $2
          AND COALESCE(po.status, 'OPEN') <> 'VOIDED'
        ORDER BY po.created_at DESC`
      : `
        SELECT po.*,
               b.bid AS booking_bid,
               COALESCE(agg.item_count, 0) AS item_count,
               COALESCE(agg.total_qty, 0) AS total_qty,
               COALESCE(ps_lat.payment_method, tx_lat.payment_method) AS payment_method,
               tx_lat.transaction_no AS transaction_no
        FROM pos_orders po
        LEFT JOIN reservations r ON r.id = po.reservation_id
        LEFT JOIN bookings b ON b.id = r.booking_id
        LEFT JOIN LATERAL (
          SELECT COUNT(poi.id) AS item_count,
                 COALESCE(SUM(poi.quantity), 0) AS total_qty
          FROM pos_order_items poi
          WHERE poi.order_id = po.id
        ) agg ON TRUE
        LEFT JOIN LATERAL (
          SELECT ps.payment_method
          FROM pos_settlements ps
          WHERE ps.pos_order_id = po.id AND ps.status = 'SUCCESS'
          ORDER BY ps.id DESC
          LIMIT 1
        ) ps_lat ON TRUE
        LEFT JOIN LATERAL (
          SELECT t.transaction_no, t.payment_method
          FROM transactions t
          WHERE t.property_id = po.property_id
            AND t.deleted_at IS NULL
            AND UPPER(COALESCE(t.source_type, '')) IN ('POS_ORDER', 'POS')
            AND t.source_id = po.id::text
          ORDER BY t.id DESC
          LIMIT 1
        ) tx_lat ON TRUE
        WHERE po.property_id = $1
          AND COALESCE(po.status, 'OPEN') <> 'VOIDED'
        ORDER BY po.created_at DESC`;
    const orderParams: any[] = reservationFilter ? [propertyId, reservationFilter] : [propertyId];
    const orders = await pool.query(orderQuery, orderParams);

    const orderIds = orders.rows
      .map((o: any) => Number(o.id))
      .filter((id: number) => Number.isInteger(id) && id > 0);

    const itemsByOrderId = new Map<number, any[]>();
    if (orderIds.length > 0) {
      const allItemsRes = await pool.query(
        `SELECT poi.*, pmi.name, pmi.item_code
           FROM pos_order_items poi
           LEFT JOIN pos_menu_items pmi ON pmi.id = poi.menu_item_id
          WHERE poi.order_id = ANY($1::int[])
          ORDER BY poi.id ASC`,
        [orderIds]
      );
      for (const row of allItemsRes.rows) {
        const oid = Number(row.order_id);
        const list = itemsByOrderId.get(oid);
        if (list) {
          list.push(row);
        } else {
          itemsByOrderId.set(oid, [row]);
        }
      }
    }

    for (const order of orders.rows) {
      order.items = itemsByOrderId.get(Number(order.id)) || [];
    }

    res.json({ status: 'OK', data: orders.rows });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.post('/api/pos/orders', createPosOrderCreateHandler({
  pool,
  connect: () => pool.connect(),
  release: (client) => client.release(),
  assertPropertyScope,
  broadcastEvent,
  checkDiscountPermission: async (poolArg, userId, propertyId) => {
    try {
      const permKeys = await getUserEffectivePermissions(poolArg, userId);
      return permKeys.includes('pos.discount.edit');
    } catch {
      // Fail-closed: if permission check fails, deny discount.
      return false;
    }
  },
}));

// ─────────────────────────────────────────────────────────────────────────
// POS CASH SETTLEMENT — POST /api/pos/orders/:id/pay
//
// Lapisan endpoint HANYA melakukan authorization + orkestrasi:
//   1. Bypass cache global idempotency ditangani di middleware (bypass path
//      canonical /api/pos/orders/<digits>/pay + 404 varian case/trailing
//      slash) — DILAKUKAN SEBELUM handler.
//   2. Auth (onboardingSecurityGuard) + permission POS edit
//      (createOperationalAccessGuard) sudah berjalan sebagai middleware global.
//   3. Handler: validasi :id & body, assertPropertyScope, panggil service.
// Service (payPosOrderCash) memiliki BEGIN/COMMIT/ROLLBACK sendiri; handler
// tidak membuka transaksi tambahan. created → 201; replay → 200.
// Identitas fingerprint internal service TIDAK berubah:
// computeCashSettlementFingerprint memakai path '/api/pos/orders/pay/cash'
// sebagai bagian hashing (bukan path HTTP publik).
// ─────────────────────────���───────────────────────────────────────────────
app.get('/api/pos/complimentary-quotas', async (req, res) => {
  const propertyIdRaw = req.query.property_id || req.query.propertyId;
  if (!propertyIdRaw) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }
  try {
    await assertPropertyScope(req, propertyId);
  } catch (scopeErr: any) {
    const sc = scopeErr?.statusCode ?? 403;
    return res.status(sc).json({
      status: 'ERROR',
      code: scopeErr?.code || 'PROPERTY_SCOPE_REQUIRED',
      message: scopeErr?.message || 'Tidak memiliki akses ke properti ini'
    });
  }

  let client: import('pg').PoolClient;
  try {
    client = await pool.connect();
  } catch (connectErr: any) {
    return res.status(500).json({ status: 'ERROR', message: 'Database connection error' });
  }
  try {
    const employees = await getComplimentaryEligibleEmployees(client, propertyId);
    res.json({ status: 'SUCCESS', data: employees });
  } catch (err: any) {
    console.error('POS complimentary quotas error', err?.message || err);
    res.status(500).json({ status: 'ERROR', message: 'Internal server error' });
  } finally {
    client.release();
  }
});

app.post('/api/pos/orders/:id/pay', async (req, res) => {
  const { property_id: propertyIdRaw, payment_method: paymentMethodRaw } = req.body;

  // Order ID dari path :id (canonical /api/pos/orders/:id/pay).
  // Validasi: seluruh string harus digit, integer positif, maksimum 2147483647 (INTEGER).
  const orderIdRaw = req.params.id;
  if (orderIdRaw === undefined || orderIdRaw === null || String(orderIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'order id is required' });
  }
  if (!/^\d+$/.test(String(orderIdRaw))) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Invalid order id' });
  }
  const orderId = Number(orderIdRaw);
  if (!Number.isInteger(orderId) || orderId <= 0 || orderId > 2147483647) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Invalid order id' });
  }

  // property_id wajib dari body.
  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  // Validasi payment_method: CASH | QRIS | TRANSFER | DEBIT (default CASH untuk backward compat).
  const paymentMethod = paymentMethodRaw
    ? String(paymentMethodRaw).trim().toUpperCase()
    : 'CASH';
  const validMethods = POS_SUPPORTED_METHODS as readonly string[];
  if (!validMethods.includes(paymentMethod)) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'UNSUPPORTED_PAYMENT_METHOD',
      message: `Metode pembayaran tidak valid. Pilihan: ${validMethods.join(', ')}`
    });
  }

  // Method-specific inputs from body.
  const methodInput: PosMethodSpecificInput = {};
  if (req.body.cash_received != null) {
    methodInput.cashReceived = req.body.cash_received;
  }
  if (req.body.payment_reference != null) {
    const ref = String(req.body.payment_reference).trim();
    methodInput.paymentReference = ref || null;
  }
  if (req.body.complimentary_employee_id != null) {
    methodInput.complimentaryEmployeeId = Number(req.body.complimentary_employee_id);
  }
  if (req.body.complimentary_pin != null) {
    methodInput.complimentaryPin = String(req.body.complimentary_pin).trim();
  }
  if (req.body.complimentary_category != null) {
    methodInput.complimentaryCategory = String(req.body.complimentary_category).trim();
  }
  if (req.body.complimentary_guest_name_or_note != null) {
    methodInput.complimentaryGuestNameOrNote = String(req.body.complimentary_guest_name_or_note).trim();
  }

  let parsedLocationId: number | undefined = undefined;
  if (req.body.location_id !== undefined && req.body.location_id !== null && String(req.body.location_id).trim() !== '') {
    const locNum = Number(req.body.location_id);
    if (!Number.isInteger(locNum) || locNum <= 0 || locNum > 2147483647) {
      return res.status(400).json({
        status: 'ERROR',
        code: 'VALIDATION_ERROR',
        message: 'location_id must be a positive integer'
      });
    }
    parsedLocationId = locNum;
  }

  // Property scope: user token properti harus cocok (kecuali super admin platform).
  // Dijalankan SEBELUM service/replay, menggunakan aktor terautentikasi.
  try {
    await assertPropertyScope(req, propertyId);
  } catch (scopeErr: any) {
    const sc = scopeErr?.statusCode ?? 403;
    return res.status(sc).json({
      status: 'ERROR',
      code: scopeErr?.code || 'PROPERTY_SCOPE_REQUIRED',
      message: scopeErr?.message || 'Tidak memiliki akses ke properti ini'
    });
  }

  // Idempotency-Key WAJIB (header). Validasi: string 1–150 non-whitespace.
  const rawKey = String(
    req.headers['idempotency-key'] || req.headers['Idempotency-Key'] || ''
  ).trim();
  if (rawKey.length === 0) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'VALIDATION_ERROR',
      message: 'Idempotency-Key header is required'
    });
  }
  if (rawKey.length > 150 || /\s/.test(rawKey)) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'VALIDATION_ERROR',
      message: 'Idempotency-Key must be 1–150 non-whitespace characters'
    });
  }
  const idempotencyKey = rawKey;

  // Aktor dari user terautentikasi — TIDAK dari body klien.
  const actorName = req.user?.full_name || req.user?.username || null;
  const actorUserId = req.user?.id?.toString() || null;

  let client: import('pg').PoolClient;
  try {
    client = await pool.connect();
  } catch (connectErr: any) {
    console.error('POS cash settlement pool.connect error', connectErr?.message || connectErr);
    res.status(500).json({ status: 'ERROR', message: 'Database connection error' });
    return;
  }
  try {
    const result = await payPosOrder(client, {
      propertyId,
      orderId,
      idempotencyKey,
      actorName: actorName ?? undefined,
      actorUserId: actorUserId ?? undefined,
      correlationId: undefined,
      paymentMethod,
      methodInput: Object.keys(methodInput).length > 0 ? methodInput : undefined,
      locationId: parsedLocationId,
    });

    const statusCode = result.created ? 201 : result.replayed ? 200 : 200;
    res.status(statusCode).json({
      status: result.created ? 'SUCCESS' : 'REPLAY',
      data: {
        settlement: result.settlement,
        sale: result.sale,
        created: result.created,
        replayed: result.replayed
      }
    });
  } catch (err: any) {
    if (err instanceof PosSettlementError) {
      res.status(err.statusCode).json({
        status: 'ERROR',
        code: err.code,
        message: err.message
      });
      return;
    }
    // Error internal — tanpa membocorkan SQL/credential.
    console.error('POS cash settlement error', err?.code || err);
    res.status(500).json({ status: 'ERROR', message: 'Internal settlement error' });
  } finally {
    client.release();
  }
});

// ─────────────────────────────────────────────────────────────────────────
// PATCH /api/pos/orders/:id/status — VOIDED bersih
//
// Handler diekstrak ke posOrderStatusHandler (factory, tanpa side effect
// impor-time). Kontrak: target hanya VOIDED; lock FOR UPDATE; deteksi
// artefak finansial (transaksi POS + settlement); audit void.
//
// Auth: onboardingSecurityGuard (global) + createOperationalAccessGuard
// (global, resource 'POS', action 'edit') sudah berjalan sebelum handler.
// assertPropertyScope dipanggil SEBELUM transaksi DB di dalam handler.
// ─────────────────────────────────────────────────────────────────────────
app.post('/api/pos/orders/:id/room-charge', async (req, res) => {
  const { property_id: propertyIdRaw, reservation_id: reservationIdRaw, notes } = req.body ?? {};

  const orderIdRaw = req.params.id;
  if (orderIdRaw === undefined || orderIdRaw === null || String(orderIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'order id is required' });
  }
  if (!/^\d+$/.test(String(orderIdRaw))) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Invalid order id' });
  }
  const orderId = Number(orderIdRaw);
  if (!Number.isInteger(orderId) || orderId <= 0 || orderId > 2147483647) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Invalid order id' });
  }

  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  if (reservationIdRaw === undefined || reservationIdRaw === null || String(reservationIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'reservation_id is required' });
  }
  const reservationId = Number(reservationIdRaw);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation_id' });
  }

  try {
    await assertPropertyScope(req, propertyId);
  } catch (scopeErr: any) {
    const sc = scopeErr?.statusCode ?? 403;
    return res.status(sc).json({
      status: 'ERROR',
      code: scopeErr?.code || 'PROPERTY_SCOPE_REQUIRED',
      message: scopeErr?.message || 'Tidak memiliki akses ke properti ini'
    });
  }

  const actorName = req.user?.full_name || req.user?.username || null;
  const actorUserId = req.user?.id?.toString() || null;
  const actorRole = (req.user as any)?.role || 'STAFF';

  let client: import('pg').PoolClient;
  try {
    client = await pool.connect();
  } catch (connectErr: any) {
    console.error('POS room charge pool.connect error', connectErr?.message || connectErr);
    res.status(500).json({ status: 'ERROR', message: 'Database connection error' });
    return;
  }
  try {
    const result = await postPosOrderToRoomFolio(client, {
      propertyId,
      orderId,
      reservationId,
      notes: typeof notes === 'string' ? notes.trim() : null,
      actorName: actorName ?? undefined,
      actorUserId: actorUserId ?? undefined,
      actorRole,
    });

    const statusCode = result.created ? 201 : 200;
    res.status(statusCode).json({
      status: 'SUCCESS',
      code: result.created ? 'POS_ORDER_BILLED_TO_ROOM' : 'POS_ORDER_BILLED_TO_ROOM_REPLAY',
      data: result,
    });
  } catch (err: any) {
    if (err instanceof PosRoomChargeError) {
      res.status(err.statusCode).json({
        status: 'ERROR',
        code: err.code,
        message: err.message,
      });
      return;
    }
    console.error('POS room charge error', err?.code || err);
    res.status(500).json({ status: 'ERROR', message: 'Internal room charge error' });
  } finally {
    client.release();
  }
});

app.patch('/api/pos/orders/:id/status', createPosOrderStatusHandler({
  pool,
  connect: () => pool.connect(),
  release: (client, discard) => { if (discard) { client.release(true); } else { client.release(); } },
  assertPropertyScope
}));

app.delete('/api/pos/orders/:id', createPosOrderDeleteHandler({
  pool,
  connect: () => pool.connect(),
  release: (client, discard) => { if (discard) { client.release(true); } else { client.release(); } },
  assertPropertyScope
}));

app.post('/api/pos/orders/batch-void-open', createPosBatchVoidOpenOrdersHandler({
  pool,
  connect: () => pool.connect(),
  release: (client, discard) => { if (discard) { client.release(true); } else { client.release(); } },
  assertPropertyScope
}));

app.get('/api/pos/orders/:id/receipt', createPosReceiptHandler({
  pool,
  connect: () => pool.connect(),
  release: (client) => client.release(),
  assertPropertyScope
}));

// ─────────────────────────────────────────────────────────────────────────
// POS ORDER DETAIL — GET /api/pos/orders/:id/detail
// POS ORDER UPDATE — PUT /api/pos/orders/:id  (POS-EDIT-1A)
// ─────────────────────────────────────────────────────────────────────────
app.get('/api/pos/orders/:id/detail', createPosOrderDetailHandler({
  pool,
  connect: () => pool.connect(),
  release: (client) => client.release(),
  assertPropertyScope,
}));

app.put('/api/pos/orders/:id', createPosOrderUpdateHandler({
  pool,
  connect: () => pool.connect(),
  release: (client) => client.release(),
  assertPropertyScope,
  checkDiscountPermission: async (poolArg, userId, propertyId) => {
    try {
      const permKeys = await getUserEffectivePermissions(poolArg, userId);
      return permKeys.includes('pos.discount.edit');
    } catch {
      // Fail-closed: if permission check fails, deny discount.
      return false;
    }
  },
}));

app.get('/api/accounting/summary', async (req, res) => {
  try {
    const propertyIdRaw = req.query.property_id;
    if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
    }
    const propertyId = Number(propertyIdRaw);
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
    }
    const propCheck = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    const accounts = await pool.query(
      'SELECT * FROM accounting_gl_accounts WHERE property_id = $1 ORDER BY code',
      [propertyId]
    );

    const entries = await pool.query(`
      SELECT j.id, j.entry_number, j.description, j.entry_date, j.source_module,
             COALESCE(SUM(CASE WHEN jl.debit > 0 THEN jl.debit ELSE 0 END), 0) AS total_debit,
             COALESCE(SUM(CASE WHEN jl.credit > 0 THEN jl.credit ELSE 0 END), 0) AS total_credit
      FROM accounting_journal_entries j
      LEFT JOIN accounting_journal_lines jl ON jl.journal_entry_id = j.id
      WHERE j.property_id = $1
      GROUP BY j.id, j.entry_number, j.description, j.entry_date, j.source_module
      ORDER BY j.entry_date DESC
    `, [propertyId]);

    const payable = await pool.query(
      'SELECT COALESCE(SUM(amount), 0) AS total FROM vendor_payables WHERE property_id = $1 AND status != $2',
      [propertyId, 'PAID']
    );
    const receivable = await pool.query(
      'SELECT COALESCE(SUM(total_amount - paid_amount), 0) AS total FROM guest_receivables WHERE property_id = $1 AND status != $2',
      [propertyId, 'PAID']
    );

    res.json({
      status: 'OK',
      data: {
        accounts: accounts.rows,
        entries: entries.rows,
        total_payable: Number(payable.rows[0]?.total || 0),
        total_receivable: Number(receivable.rows[0]?.total || 0)
      }
    });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.get('/api/guest-profiles', async (req, res) => {
  try {
    const profiles = await pool.query('SELECT * FROM guest_profiles ORDER BY updated_at DESC, full_name');
    res.json({ status: 'OK', data: profiles.rows });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.post('/api/guest-profiles', async (req, res) => {
  const { full_name, email, phone, id_number, nationality, birth_date, preferences, loyalty_tier, notes, privacy_flags, is_blacklisted } = req.body;

  try {
    const result = await pool.query(
      `INSERT INTO guest_profiles (full_name, email, phone, id_number, nationality, birth_date, preferences, loyalty_tier, notes, privacy_flags, is_blacklisted)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [full_name || null, email || null, phone || null, id_number || null, nationality || null, birth_date || null, preferences ? JSON.stringify(preferences) : null, loyalty_tier || 'REGULAR', notes || null, privacy_flags ? JSON.stringify(privacy_flags) : '{}', Boolean(is_blacklisted)]
    );

    res.status(201).json({ status: 'SUCCESS', data: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.get('/api/hr/employees', async (req, res) => {
  try {
    const employees = await pool.query('SELECT * FROM hr_employees ORDER BY full_name');
    res.json({ status: 'OK', data: employees.rows });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.get('/api/hr/payroll', async (req, res) => {
  try {
    const payroll = await pool.query(`
      SELECT pr.*, he.full_name, he.position, he.department
      FROM payroll_records pr
      LEFT JOIN hr_employees he ON he.id = pr.employee_id
      ORDER BY pr.created_at DESC
    `);
    res.json({ status: 'OK', data: payroll.rows });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.post('/api/hr/payroll', async (req, res) => {
  const { employee_id, period, base_salary, bonus, deductions } = req.body;

  try {
    const base = Number(base_salary || 0);
    const bonusAmount = Number(bonus || 0);
    const deductionAmount = Number(deductions || 0);
    const net = base + bonusAmount - deductionAmount;

    const result = await pool.query(
      `INSERT INTO payroll_records (employee_id, period, base_salary, bonus, deductions, net_salary, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'READY')
       RETURNING *`,
      [employee_id, period || '2026-08', base, bonusAmount, deductionAmount, net]
    );

    res.status(201).json({ status: 'SUCCESS', data: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.post('/api/accounting/journal', async (req, res) => {
  const { property_id: propertyIdRaw, description, source_module, source_ref, lines } = req.body;

  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  if (!Array.isArray(lines) || lines.length === 0) {
    return res.status(400).json({ status: 'ERROR', message: 'journal lines required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Validate property exists
    const propCheck = await client.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    // Validate all GL accounts belong to this property
    for (const line of lines) {
      const account = await client.query('SELECT id, property_id FROM accounting_gl_accounts WHERE id = $1', [line.account_id]);
      if (!hasRows(account)) {
        await client.query('ROLLBACK');
        return res.status(404).json({ status: 'ERROR', message: `GL account ${line.account_id} not found` });
      }
      if (Number(account.rows[0].property_id) !== propertyId) {
        await client.query('ROLLBACK');
        return res.status(403).json({ status: 'ERROR', code: 'CROSS_PROPERTY_ACCOUNT', message: `GL account ${line.account_id} belongs to a different property` });
      }
    }

    const entryNumber = `JRN-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Date.now().toString().slice(-6)}`;
    const entry = await client.query(
      `INSERT INTO accounting_journal_entries (property_id, entry_number, description, source_module, source_ref)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [propertyId, entryNumber, description || 'Manual journal', source_module || 'PMS', source_ref || null]
    );

    for (const line of lines) {
      await client.query(
        `INSERT INTO accounting_journal_lines (journal_entry_id, account_id, debit, credit, description)
         VALUES ($1, $2, $3, $4, $5)`,
        [entry.rows[0].id, line.account_id, Number(line.debit || 0), Number(line.credit || 0), line.description || null]
      );
    }

    await client.query('COMMIT');
    res.status(201).json({ status: 'SUCCESS', data: entry.rows[0] });
  } catch (err: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ status: 'ERROR', message: err.message });
  } finally {
    client.release();
  }
});

app.post('/api/accounting/receivables', async (req, res) => {
  const { property_id: propertyIdRaw, reservation_id, guest_name, total_amount, paid_amount, status } = req.body;

  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  try {
    const propCheck = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    let effectiveReservationId: number | null = null;
    if (reservation_id !== undefined && reservation_id !== null && String(reservation_id).trim() !== '') {
      effectiveReservationId = Number(reservation_id);
      if (!Number.isInteger(effectiveReservationId) || effectiveReservationId <= 0) {
        return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation_id' });
      }

      const resCheck = await pool.query(`
        SELECT r.id, r.booking_id, b.property_id AS booking_property_id
        FROM reservations r
        LEFT JOIN bookings b ON b.id = r.booking_id
        WHERE r.id = $1
      `, [effectiveReservationId]);

      if ((resCheck.rowCount ?? 0) === 0) {
        return res.status(404).json({ status: 'ERROR', code: 'RESERVATION_NOT_FOUND', message: `reservation ${effectiveReservationId} not found` });
      }

      const bookingPropertyId = resCheck.rows[0].booking_property_id;
      if (bookingPropertyId === null || bookingPropertyId === undefined) {
        return res.status(422).json({ status: 'ERROR', code: 'RESERVATION_INTEGRITY_ERROR', message: 'Reservation lacks authoritative booking property ownership' });
      }

      if (Number(bookingPropertyId) !== propertyId) {
        return res.status(403).json({ status: 'ERROR', code: 'CROSS_PROPERTY_RESERVATION', message: 'Reservation belongs to a different property' });
      }
    }

    const result = await pool.query(
      `INSERT INTO guest_receivables (property_id, reservation_id, guest_name, total_amount, paid_amount, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [propertyId, effectiveReservationId, guest_name || 'Guest', Number(total_amount || 0), Number(paid_amount || 0), status || 'OPEN']
    );

    res.status(201).json({ status: 'SUCCESS', data: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.post('/api/accounting/payables', async (req, res) => {
  const { property_id: propertyIdRaw, vendor_name, invoice_number, due_date, amount, status } = req.body;

  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  try {
    const propCheck = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    const result = await pool.query(
      `INSERT INTO vendor_payables (property_id, vendor_name, invoice_number, due_date, amount, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [propertyId, vendor_name || 'Vendor', invoice_number || null, due_date || null, Number(amount || 0), status || 'OPEN']
    );

    res.status(201).json({ status: 'SUCCESS', data: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.patch('/api/rooms/:id/status', async (req, res) => {
  const roomId = Number(req.params.id);
  const { status, force_hk_override } = req.body;

  if (!status) {
    return res.status(400).json({ status: 'ERROR', message: 'missing status' });
  }

  const mappedStatus = normalizeRoomPhysicalStatus(status);
  if (!mappedStatus) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid status' });
  }

  const client = await pool.connect();
  try {
    const propertyId = parsePropertyId(req.body.property_id, 'property_id');
    await assertPropertyExists(pool, propertyId);

    await client.query('BEGIN');
    await assertRoomBelongsToProperty(client, roomId, propertyId);

    const currentRoom = await client.query('SELECT status FROM rooms WHERE id = $1', [roomId]);
    const currentPhysicalStatus = currentRoom.rows[0]?.status;

    // Check allow_calendar_room_status_override setting if attempting Dirty -> Ready transition
    const isTransitionToReady = (mappedStatus === 'VACANT_CLEAN' || mappedStatus === 'INSPECTED') &&
      (currentPhysicalStatus === 'VACANT_DIRTY' || currentPhysicalStatus === 'CLEANING' || currentPhysicalStatus === 'DIRTY');

    if (isTransitionToReady && !force_hk_override) {
      const hkSet = await client.query(
        'SELECT allow_calendar_room_status_override FROM property_housekeeping_settings WHERE property_id = $1',
        [propertyId]
      );
      const allowOverride = hkSet.rows.length > 0 ? Boolean(hkSet.rows[0].allow_calendar_room_status_override) : false;
      if (!allowOverride) {
        await client.query('ROLLBACK');
        return res.status(403).json({
          status: 'ERROR',
          code: 'OVERRIDE_DISABLED',
          message: 'Perubahan status kesiapan kamar dari kalender dinonaktifkan oleh pengaturan housekeeping properti. Kesiapan kamar harus diselesaikan melalui alur kerja Housekeeping.'
        });
      }
    }

    const result = await client.query(
      'UPDATE rooms SET status = $1 WHERE id = $2 RETURNING *',
      [mappedStatus, roomId]
    );
    if (!hasRows(result)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'room not found' });
    }

    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      ['PMS', 'UPDATE_STATUS', 'ROOM', roomId, JSON.stringify({ input_status: status, status: mappedStatus, force_hk_override: Boolean(force_hk_override) }), req.headers['x-correlation-id'] || null, propertyId]
    );

    if (mappedStatus === 'VACANT_DIRTY' || mappedStatus === 'DIRTY') {
      await ensureDirtyRoomCleaningTask(client, propertyId, roomId, { sourceType: 'ROOM_STATUS_MUTATION' });
    }

    await client.query('COMMIT');
    broadcastEvent('RoomStatusUpdated', { room_id: roomId, status: mappedStatus, timestamp: new Date().toISOString() }, propertyId);
    res.json({ status: 'SUCCESS', data: result.rows[0] });
  } catch (err: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ status: 'ERROR', message: err.message });
  } finally {
    client.release();
  }
});

app.post('/api/reservations/:id/extend', async (req, res) => {
  const reservationId = Number(req.params.id);
  const requestedCheckOut = normalizeHotelDate(req.body?.new_check_out);

  if (!Number.isFinite(reservationId)) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid reservation id' });
  }

  if (!requestedCheckOut) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid new_check_out' });
  }

  const client = await pool.connect();

  try {
    const propertyId = assertPropertyId(req.body);
    await assertPropertyExists(pool, propertyId);
    await assertReservationBelongsToProperty(pool, reservationId, propertyId);

    await client.query('BEGIN');

    // C2C2: Initial plain read to discover room_id (NOT authoritative).
    const initialRead = await client.query('SELECT * FROM reservations WHERE id = $1', [reservationId]);
    if (!hasRows(initialRead)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'reservation not found' });
    }

    const initialState = initialRead.rows[0];
    const roomId = Number(initialState.room_id);
    const initialRoomTypeId = initialState.room_type_id != null ? Number(initialState.room_type_id) : null;
    const initialRoomTypeSnapshot = initialState.booked_room_type_id_snapshot != null ? Number(initialState.booked_room_type_id_snapshot) : initialRoomTypeId;

    // C2C2: Canonical lock order — ROOM FOR UPDATE first.
    await client.query('SELECT id FROM rooms WHERE id = $1 FOR UPDATE', [roomId]);

    // C2C2: RESERVATION FOR UPDATE second, then revalidate.
    const reservationResult = await client.query('SELECT * FROM reservations WHERE id = $1 FOR UPDATE', [reservationId]);
    if (!hasRows(reservationResult)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'reservation not found' });
    }

    const reservation = reservationResult.rows[0];

    // C2C2: Revalidate that authoritative state has not changed since initial plain read.
    if (Number(reservation.room_id) !== roomId) {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'reservation room changed during extend; retry' });
    }
    if (reservation.room_type_id != null && initialRoomTypeId !== null && Number(reservation.room_type_id) !== initialRoomTypeId) {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'reservation room type changed during extend; retry' });
    }
    if (reservation.booked_room_type_id_snapshot != null && initialRoomTypeSnapshot !== null && Number(reservation.booked_room_type_id_snapshot) !== initialRoomTypeSnapshot) {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'reservation type snapshot changed during extend; retry' });
    }
    if (hotelDateKey(reservation.check_in) !== hotelDateKey(initialState.check_in) || hotelDateKey(reservation.check_out) !== hotelDateKey(initialState.check_out)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'reservation dates changed during extend; retry' });
    }

    const currentStatus = String(reservation.status || '').toUpperCase();
    if (currentStatus !== 'BOOKED' && currentStatus !== 'CHECKED_IN') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        message: `reservation status ${currentStatus || 'UNKNOWN'} cannot be extended`
      });
    }

    const oldCheckOut = hotelDateKey(reservation.check_out);
    const checkIn = hotelDateKey(reservation.check_in);
    if (!oldCheckOut || !checkIn) {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'reservation dates are invalid' });
    }

    if (requestedCheckOut === oldCheckOut) {
      await client.query('COMMIT');
      return res.json({
        status: 'SUCCESS',
        data: withReservationHotelDates(reservation),
        meta: {
          operation: 'EXTEND',
          no_op: true,
          reservation_id: reservationId,
          old_check_out: oldCheckOut,
          new_check_out: requestedCheckOut,
          delta_dates: [],
          inventory_delta: 0
        }
      });
    }

    if (requestedCheckOut <= checkIn) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        message: 'new_check_out must be after check_in'
      });
    }

    if (requestedCheckOut < oldCheckOut) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        message: 'use POST /api/reservations/:id/shorten for earlier check_out'
      });
    }

    const roomType = await resolveReservationRoomType(client, roomId);
    const deltaDates = enumerateHotelDates(oldCheckOut, requestedCheckOut);

    const overlap = await findActiveRoomOverlap(client, roomId, oldCheckOut, requestedCheckOut, reservationId);
    if (hasRows(overlap)) {
      await client.query('ROLLBACK');
      return sendRoomOverlapConflict(res);
    }
    const blockOverlap = await findActiveOperationalBlockOverlap(client, roomId, oldCheckOut, requestedCheckOut);
    if (hasRows(blockOverlap)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'CONFLICT',
        code: 'ROOM_OUT_OF_SERVICE',
        message: 'room is out of order or out of service during requested extension'
      });
    }

    const availabilityRows = await lockAndValidateAvailabilityDates(client, roomType, deltaDates, 'EXTEND');
    const roomTypeId = requireCanonicalRoomTypeId(roomType, 'reservation extend');

    for (const date of deltaDates) {
      await mutateCanonicalAvailabilityRow(
        client,
        availabilityRows.get(canonicalAvailabilityKey(roomTypeId, date))!,
        1
      );
    }

    // Determine nightly pricing for extension
    let nightlyRate = 0;
    const requestedNightlyRate = req.body?.additional_night_rate !== undefined
      ? Number(req.body.additional_night_rate)
      : (req.body?.nightly_rate !== undefined ? Number(req.body.nightly_rate) : undefined);

    const isManual = Boolean(reservation.is_manual_override || req.body?.is_manual_override || reservation.ota_source_id || reservation.booking_type === 'OTA');
    const manualReason = req.body?.manual_override_reason || reservation.manual_override_reason || (reservation.ota_source_id ? 'OTA Extension' : (isManual ? 'Manual Override' : null));

    if (requestedNightlyRate !== undefined && !isNaN(requestedNightlyRate) && requestedNightlyRate >= 0) {
      nightlyRate = Math.round(requestedNightlyRate);
    } else {
      // Lookup latest nightly rate snapshot
      const prevRateRes = await client.query(
        `SELECT final_room_rate, base_rate FROM reservation_nightly_rates
         WHERE reservation_id = $1
         ORDER BY stay_date DESC LIMIT 1`,
        [reservationId]
      );
      if (prevRateRes.rows.length > 0) {
        nightlyRate = Math.round(Number(prevRateRes.rows[0].final_room_rate || prevRateRes.rows[0].base_rate || 0));
      } else {
        const existingNights = enumerateHotelDates(checkIn, oldCheckOut).length || 1;
        nightlyRate = Math.round(Number(reservation.total_price || 0) / existingNights);
      }
    }

    const deltaCharge = nightlyRate * deltaDates.length;

    // Idempotent Folio Charge Posting
    const sourceId = `EXTEND-${reservationId}-${oldCheckOut}-${requestedCheckOut}`;
    const existingFolioRes = await client.query(
      `SELECT id FROM folio_entries
       WHERE reservation_id = $1 AND source_type = 'STAY_EXTENSION' AND source_id = $2 AND is_voided = FALSE`,
      [reservationId, sourceId]
    );

    let folioEntryId: number;
    if (existingFolioRes.rows.length > 0) {
      folioEntryId = Number(existingFolioRes.rows[0].id);
      await client.query(
        `UPDATE folio_entries
         SET amount = $1, base_amount = $1, unit_price = $2, quantity = $3
         WHERE id = $4`,
        [deltaCharge, nightlyRate, deltaDates.length, folioEntryId]
      );
    } else {
      const folioInsert = await client.query(
        `INSERT INTO folio_entries (
          reservation_id, property_id, entry_type, source_type, source_id,
          description, amount, direction, base_amount, unit_price, quantity,
          status, revenue_category, actor_name_snapshot, actor_role_snapshot
        ) VALUES (
          $1, $2, 'ROOM_CHARGE', 'STAY_EXTENSION', $3,
          $4, $5, 'DEBIT', $5, $6, $7,
          'POSTED', 'ROOM_SALES', $8, $9
        ) RETURNING id`,
        [
          reservationId,
          propertyId,
          sourceId,
          `Perpanjangan Menginap (${deltaDates.length} malam: ${oldCheckOut} s/d ${requestedCheckOut})`,
          deltaCharge,
          nightlyRate,
          deltaDates.length,
          req.body?.actor_name || 'Front Desk',
          req.body?.actor_role || 'STAFF'
        ]
      );
      folioEntryId = Number(folioInsert.rows[0].id);
    }

    // Canonical Transaction Projection (SALE)
    try {
      await projectFolioEntryToTransaction(client, folioEntryId, { propertyId });
    } catch (projErr: any) {
      console.warn('[Transactions] Stay extension projection warning:', projErr.message);
    }

    // Upsert nightly rates snapshots
    for (const stayDate of deltaDates) {
      await client.query(
        `INSERT INTO reservation_nightly_rates (
          reservation_id, property_id, stay_date,
          room_type_id, room_type_code_snapshot, room_type_name_snapshot,
          base_rate, applied_override_rate, final_room_rate,
          service_amount, tax_amount, total_amount,
          is_manual_override, manual_override_reason, created_at
        ) VALUES (
          $1, $2, $3,
          $4, $5, $6,
          $7, $8, $9,
          0, 0, $10,
          $11, $12, NOW()
        )
        ON CONFLICT (reservation_id, stay_date) DO UPDATE SET
          room_type_id = EXCLUDED.room_type_id,
          room_type_code_snapshot = EXCLUDED.room_type_code_snapshot,
          room_type_name_snapshot = EXCLUDED.room_type_name_snapshot,
          base_rate = EXCLUDED.base_rate,
          applied_override_rate = EXCLUDED.applied_override_rate,
          final_room_rate = EXCLUDED.final_room_rate,
          total_amount = EXCLUDED.total_amount,
          is_manual_override = EXCLUDED.is_manual_override,
          manual_override_reason = EXCLUDED.manual_override_reason`,
        [
          reservationId,
          propertyId,
          stayDate,
          roomType.roomTypeId,
          null,
          roomType.roomTypeName,
          nightlyRate,
          isManual ? nightlyRate : null,
          nightlyRate,
          nightlyRate,
          isManual,
          manualReason
        ]
      );
    }

    // Reconcile total price from nightly rates + stay charges
    const sumRatesRes = await client.query(
      `SELECT COALESCE(SUM(total_amount), 0) AS total_stay_charge
       FROM reservation_nightly_rates WHERE reservation_id = $1`,
      [reservationId]
    );
    const newStaySubtotal = Number(sumRatesRes.rows[0].total_stay_charge) || (Number(reservation.total_price || 0) + deltaCharge);

    // Sum other non-room charges if any
    const otherChargesRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS other_charges
       FROM folio_entries
       WHERE reservation_id = $1 AND direction = 'DEBIT' AND is_voided = FALSE
       AND source_type NOT IN ('ROOM_CHARGE', 'STAY_EXTENSION')
       AND entry_type NOT IN ('ROOM_CHARGE', 'STAY_EXTENSION', 'DEPOSIT_UNAPPLY')`,
      [reservationId]
    );
    const otherCharges = Number(otherChargesRes.rows[0].other_charges || 0);
    const discountAmount = Number(reservation.discount_amount || 0);

    const finalTotalPrice = Math.max(0, newStaySubtotal + otherCharges - discountAmount);

    // Reconcile payments strictly from payment_transactions
    const paymentsRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS total_paid
       FROM payment_transactions
       WHERE reservation_id = $1 AND status = 'SUCCESS' AND transaction_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')`,
      [reservationId]
    );
    const totalPaid = Number(paymentsRes.rows[0].total_paid || 0);
    const appliedDepositRes = await client.query(
      `SELECT COALESCE(applied_deposit, 0) AS applied_deposit FROM reservations WHERE id = $1`,
      [reservationId]
    );
    const appliedDeposit = Number(appliedDepositRes.rows[0].applied_deposit || 0);
    const effectiveSettlement = totalPaid + appliedDeposit;
    const newRemainingBalance = Math.max(0, finalTotalPrice - effectiveSettlement);
    const newPaymentStatus = effectiveSettlement >= finalTotalPrice && finalTotalPrice > 0
      ? 'PAID'
      : (effectiveSettlement > 0 ? 'PARTIAL' : 'UNPAID');

    // Update reservation
    await client.query(
      `UPDATE reservations
       SET check_out = $1,
           subtotal_amount = $2,
           total_price = $3,
           amount_paid = $4,
           applied_deposit = $5,
           remaining_balance = $6,
           payment_status = $7
       WHERE id = $8`,
      [
        requestedCheckOut,
        newStaySubtotal + otherCharges,
        finalTotalPrice,
        totalPaid,
        appliedDeposit,
        newRemainingBalance,
        newPaymentStatus,
        reservationId
      ]
    );

    const bookingId = Number(reservation.booking_id || 0);
    let bid: string | null = null;
    if (Number.isFinite(bookingId) && bookingId > 0) {
      const bookingResult = await client.query('SELECT bid FROM bookings WHERE id = $1', [bookingId]);
      if (hasRows(bookingResult)) {
        bid = String(bookingResult.rows[0].bid || null);
      }
    }

    const extendActor = resolveAuditActorName(req, req.body?.actor_name);
    const auditPayload = {
      operation: 'EXTEND',
      reservation_id: reservationId,
      booking_id: bookingId || null,
      bid,
      old_check_out: oldCheckOut,
      new_check_out: requestedCheckOut,
      delta_dates: deltaDates,
      inventory_delta: deltaDates.length,
      nightly_rate: nightlyRate,
      delta_charge: deltaCharge,
      new_total_price: finalTotalPrice,
      amount_paid: totalPaid,
      remaining_balance: newRemainingBalance,
      room_type: roomType.roomTypeName,
      room_type_id: roomType.roomTypeId,
      ...(extendActor ? { actor: extendActor, actor_name_snapshot: extendActor } : {})
    };

    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      ['PMS', 'EXTEND', 'RESERVATION', reservationId, JSON.stringify(auditPayload), req.headers['x-correlation-id'] || null, propertyId]
    );

    await client.query('COMMIT');
    broadcastEvent('ReservationUpdated', {
      reservation_id: reservationId,
      room_id: roomId,
      guest_name: reservation.guest_name,
      operation: 'EXTEND',
      old_check_out: oldCheckOut,
      new_check_out: requestedCheckOut,
      timestamp: new Date().toISOString()
    }, propertyId);
    const canonicalDto = await getCanonicalReservationDto(pool, reservationId);

    return res.json({
      status: 'SUCCESS',
      data: canonicalDto,
      meta: auditPayload
    });
  } catch (err: any) {
    await client.query('ROLLBACK');
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ status: 'ERROR', code: err.code, message: err.message });
    }
    if (isRoomOverlapViolation(err)) {
      return sendRoomOverlapConflict(res);
    }
    const message = String(err?.message || err);
    if (
      message.includes('availability row missing') ||
      message.includes('INVENTORY_INTEGRITY_ERROR') ||
      message.includes('capacity exhausted') ||
      message.includes('reserved_qty underflow') ||
      message.includes('room not found')
    ) {
      return res.status(409).json({ status: 'ERROR', message });
    }
    res.status(500).json({ status: 'ERROR', message });
  } finally {
    client.release();
  }
});

app.post('/api/reservations/:id/shorten', async (req, res) => {
  const reservationId = Number(req.params.id);
  const requestedCheckOut = normalizeHotelDate(req.body?.new_check_out);

  if (!Number.isFinite(reservationId)) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid reservation id' });
  }

  if (!requestedCheckOut) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid new_check_out' });
  }

  const client = await pool.connect();

  try {
    const propertyId = assertPropertyId(req.body);
    await assertPropertyExists(pool, propertyId);
    await assertReservationBelongsToProperty(pool, reservationId, propertyId);

    await client.query('BEGIN');

    const reservationResult = await client.query('SELECT * FROM reservations WHERE id = $1 FOR UPDATE', [reservationId]);
    if (!hasRows(reservationResult)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'reservation not found' });
    }

    const reservation = reservationResult.rows[0];
    const currentStatus = String(reservation.status || '').toUpperCase();
    if (currentStatus !== 'BOOKED') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        message: `reservation status ${currentStatus || 'UNKNOWN'} cannot be shortened`
      });
    }

    const oldCheckOut = hotelDateKey(reservation.check_out);
    const checkIn = hotelDateKey(reservation.check_in);
    if (!oldCheckOut || !checkIn) {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'reservation dates are invalid' });
    }

    if (requestedCheckOut === oldCheckOut) {
      await client.query('COMMIT');
      const canonicalDto = await getCanonicalReservationDto(pool, reservationId);
      return res.json({
        status: 'SUCCESS',
        data: canonicalDto,
        meta: {
          operation: 'SHORTEN',
          no_op: true,
          reservation_id: reservationId,
          old_check_out: oldCheckOut,
          new_check_out: requestedCheckOut,
          delta_dates: [],
          inventory_delta: 0
        }
      });
    }

    if (requestedCheckOut <= checkIn) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        message: 'new_check_out must be after check_in'
      });
    }

    if (requestedCheckOut > oldCheckOut) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        message: 'use POST /api/reservations/:id/extend for later check_out'
      });
    }

    const roomType = await resolveReservationRoomType(client, Number(reservation.room_id));
    const deltaDates = enumerateHotelDates(requestedCheckOut, oldCheckOut);

    const availabilityRows = await lockAndValidateAvailabilityDates(client, roomType, deltaDates, 'SHORTEN');
    const roomTypeId = requireCanonicalRoomTypeId(roomType, 'reservation shorten');

    for (const date of deltaDates) {
      await mutateCanonicalAvailabilityRow(
        client,
        availabilityRows.get(canonicalAvailabilityKey(roomTypeId, date))!,
        -1
      );
    }

    // Shortening logic
    const removedRatesRes = await client.query(
      `SELECT COALESCE(SUM(total_amount), 0) AS removed_amount
       FROM reservation_nightly_rates
       WHERE reservation_id = $1 AND stay_date >= $2 AND stay_date < $3`,
      [reservationId, requestedCheckOut, oldCheckOut]
    );
    let shortenAmount = Number(removedRatesRes.rows[0].removed_amount || 0);
    if (shortenAmount === 0) {
      const oldNights = enumerateHotelDates(checkIn, oldCheckOut).length || 1;
      const avgRate = Math.round(Number(reservation.total_price || 0) / oldNights);
      shortenAmount = avgRate * deltaDates.length;
    }

    // Delete shortened nights from reservation_nightly_rates
    await client.query(
      `DELETE FROM reservation_nightly_rates
       WHERE reservation_id = $1 AND stay_date >= $2 AND stay_date < $3`,
      [reservationId, requestedCheckOut, oldCheckOut]
    );

    // Post Folio Adjustment / Credit Entry
    const sourceId = `SHORTEN-${reservationId}-${requestedCheckOut}-${oldCheckOut}`;
    const existingAdjRes = await client.query(
      `SELECT id FROM folio_entries
       WHERE reservation_id = $1 AND source_type = 'STAY_SHORTEN' AND source_id = $2 AND is_voided = FALSE`,
      [reservationId, sourceId]
    );

    if (existingAdjRes.rows.length === 0) {
      await client.query(
        `INSERT INTO folio_entries (
          reservation_id, property_id, entry_type, source_type, source_id,
          description, amount, direction, base_amount, unit_price, quantity,
          status, revenue_category, actor_name_snapshot, actor_role_snapshot
        ) VALUES (
          $1, $2, 'STAY_SHORTEN_ADJUSTMENT', 'STAY_SHORTEN', $3,
          $4, $5, 'CREDIT', $5, $6, $7,
          'POSTED', 'ROOM_SALES', $8, $9
        )`,
        [
          reservationId,
          propertyId,
          sourceId,
          `Pengurangan Masa Menginap (${deltaDates.length} malam: ${requestedCheckOut} s/d ${oldCheckOut})`,
          shortenAmount,
          Math.round(shortenAmount / (deltaDates.length || 1)),
          deltaDates.length,
          req.body?.actor_name || 'Front Desk',
          req.body?.actor_role || 'STAFF'
        ]
      );
    }

    // Reconcile total price from remaining nightly rates
    const sumRatesRes = await client.query(
      `SELECT COALESCE(SUM(total_amount), 0) AS total_stay_charge
       FROM reservation_nightly_rates WHERE reservation_id = $1`,
      [reservationId]
    );
    const newStaySubtotal = Number(sumRatesRes.rows[0].total_stay_charge) || Math.max(0, Number(reservation.total_price || 0) - shortenAmount);

    const otherChargesRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS other_charges
       FROM folio_entries
       WHERE reservation_id = $1 AND direction = 'DEBIT' AND is_voided = FALSE
       AND source_type NOT IN ('ROOM_CHARGE', 'STAY_EXTENSION')
       AND entry_type NOT IN ('ROOM_CHARGE', 'STAY_EXTENSION', 'DEPOSIT_UNAPPLY')`,
      [reservationId]
    );
    const otherCharges = Number(otherChargesRes.rows[0].other_charges || 0);
    const discountAmount = Number(reservation.discount_amount || 0);

    const finalTotalPrice = Math.max(0, newStaySubtotal + otherCharges - discountAmount);

    // Reconcile payments strictly from payment_transactions
    const paymentsRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS total_paid
       FROM payment_transactions
       WHERE reservation_id = $1 AND status = 'SUCCESS' AND transaction_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')`,
      [reservationId]
    );
    const totalPaid = Number(paymentsRes.rows[0].total_paid || 0);
    const appliedDepositRes = await client.query(
      `SELECT COALESCE(applied_deposit, 0) AS applied_deposit FROM reservations WHERE id = $1`,
      [reservationId]
    );
    const appliedDeposit = Number(appliedDepositRes.rows[0].applied_deposit || 0);
    const effectiveSettlement = totalPaid + appliedDeposit;
    const newRemainingBalance = Math.max(0, finalTotalPrice - effectiveSettlement);
    const newPaymentStatus = effectiveSettlement > finalTotalPrice
      ? 'OVERPAID'
      : (effectiveSettlement === finalTotalPrice && finalTotalPrice > 0 ? 'PAID' : (effectiveSettlement > 0 ? 'PARTIAL' : 'UNPAID'));

    // Update reservation
    await client.query(
      `UPDATE reservations
       SET check_out = $1,
           subtotal_amount = $2,
           total_price = $3,
           amount_paid = $4,
           applied_deposit = $5,
           remaining_balance = $6,
           payment_status = $7
       WHERE id = $8`,
      [
        requestedCheckOut,
        newStaySubtotal + otherCharges,
        finalTotalPrice,
        totalPaid,
        appliedDeposit,
        newRemainingBalance,
        newPaymentStatus,
        reservationId
      ]
    );

    const bookingId = Number(reservation.booking_id || 0);
    let bid: string | null = null;
    if (Number.isFinite(bookingId) && bookingId > 0) {
      const bookingResult = await client.query('SELECT bid FROM bookings WHERE id = $1', [bookingId]);
      if (hasRows(bookingResult)) {
        bid = String(bookingResult.rows[0].bid || null);
      }
    }

    const shortenActor = resolveAuditActorName(req, req.body?.actor_name);
    const auditPayload = {
      operation: 'SHORTEN',
      reservation_id: reservationId,
      booking_id: bookingId || null,
      bid,
      old_check_out: oldCheckOut,
      new_check_out: requestedCheckOut,
      delta_dates: deltaDates,
      inventory_delta: -deltaDates.length,
      shorten_amount: shortenAmount,
      new_total_price: finalTotalPrice,
      amount_paid: totalPaid,
      remaining_balance: newRemainingBalance,
      overpayment: totalPaid > finalTotalPrice ? totalPaid - finalTotalPrice : 0,
      room_type: roomType.roomTypeName,
      room_type_id: roomType.roomTypeId,
      ...(shortenActor ? { actor: shortenActor, actor_name_snapshot: shortenActor } : {})
    };

    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      ['PMS', 'SHORTEN', 'RESERVATION', reservationId, JSON.stringify(auditPayload), req.headers['x-correlation-id'] || null, propertyId]
    );

    await client.query('COMMIT');
    broadcastEvent('ReservationUpdated', {
      reservation_id: reservationId,
      room_id: reservation.room_id,
      guest_name: reservation.guest_name,
      operation: 'SHORTEN',
      old_check_out: oldCheckOut,
      new_check_out: requestedCheckOut,
      timestamp: new Date().toISOString()
    }, propertyId);
    const canonicalDto = await getCanonicalReservationDto(pool, reservationId);

    return res.json({
      status: 'SUCCESS',
      data: canonicalDto,
      meta: auditPayload
    });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ status: 'ERROR', code: err.code, message: err.message });
    }
    const message = String(err?.message || err);
    if (
      message.includes('availability row missing') ||
      message.includes('INVENTORY_INTEGRITY_ERROR') ||
      message.includes('capacity exhausted') ||
      message.includes('reserved_qty underflow') ||
      message.includes('room not found')
    ) {
      return res.status(409).json({ status: 'ERROR', message });
    }
    res.status(500).json({ status: 'ERROR', message });
  } finally {
    client.release();
  }
});

app.post('/api/reservations/:id/checkin', async (req, res) => {
  const reservationId = Number(req.params.id);
  const client = await pool.connect();

  try {
    const propertyId = assertPropertyId(req.body);
    await assertPropertyExists(pool, propertyId);
    await assertReservationBelongsToProperty(pool, reservationId, propertyId);

    await client.query('BEGIN');

    // C2C2: Initial plain read to discover room_id (NOT authoritative).
    const initialRead = await client.query('SELECT * FROM reservations WHERE id = $1', [reservationId]);
    if (!hasRows(initialRead)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'reservation not found' });
    }
    const initialState = initialRead.rows[0];
    const roomId = Number(initialState.room_id);

    // C2C2: Canonical lock order — ROOM FOR UPDATE first.
    await client.query('SELECT id FROM rooms WHERE id = $1 FOR UPDATE', [roomId]);

    // C2C2: RESERVATION FOR UPDATE second, then revalidate.
    const reservation = await client.query('SELECT * FROM reservations WHERE id = $1 FOR UPDATE', [reservationId]);
    if (!hasRows(reservation)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', message: 'reservation not found' });
    }

    const current = reservation.rows[0];

    // C2C2: Revalidate that room_id has not changed since initial plain read.
    if (Number(current.room_id) !== roomId) {
      await client.query('ROLLBACK');
      return res.status(409).json({ status: 'ERROR', message: 'reservation room changed during checkin; retry' });
    }

    const currentStatus = String(current.status || '').toUpperCase();
    if (currentStatus === 'CANCELLED' || currentStatus === 'CHECKED_OUT') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        message: `reservation status ${currentStatus} cannot be checked in`
      });
    }

    if (!current.room_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        code: 'ROOM_NOT_ASSIGNED',
        message: 'Kamar belum ditentukan untuk reservasi ini.'
      });
    }

    // C2C2: Overlap check after ROOM + RESERVATION locks.

    // KTP-MATCH-1: PRIMARY_GUEST CAS revalidation.
    // This runs independently of force/override_guest_identity/override_housekeeping.
    const expectedPrimaryGuestId = req.body?.expected_primary_guest_id
      ? Number(req.body.expected_primary_guest_id)
      : null;
    if (expectedPrimaryGuestId !== null && Number.isInteger(expectedPrimaryGuestId) && expectedPrimaryGuestId > 0) {
      const primaryGuestCheck = await client.query(
        `SELECT rg.guest_id FROM reservation_guests rg
         WHERE rg.reservation_id = $1 AND rg.role = 'PRIMARY_GUEST' FOR UPDATE`,
        [reservationId]
      );
      if (!hasRows(primaryGuestCheck)) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          status: 'ERROR',
          code: 'PRIMARY_GUEST_CHANGED',
          message: 'PRIMARY_GUEST relation not found for this reservation.'
        });
      }
      const currentPrimaryGuestId = Number(primaryGuestCheck.rows[0].guest_id);
      if (currentPrimaryGuestId !== expectedPrimaryGuestId) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          status: 'ERROR',
          code: 'PRIMARY_GUEST_CHANGED',
          message: 'PRIMARY_GUEST has changed since the identity was confirmed. Please refresh and retry.'
        });
      }
    }

    // C2C2: Overlap check after ROOM + RESERVATION locks.
    const overlap = await findActiveRoomOverlap(client, roomId, current.check_in, current.check_out, reservationId);
    if (hasRows(overlap)) {
      await client.query('ROLLBACK');
      return sendRoomOverlapConflict(res);
    }
    const blockOverlap = await findActiveOperationalBlockOverlap(client, roomId, current.check_in, current.check_out);
    if (hasRows(blockOverlap)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'CONFLICT',
        code: 'ROOM_OUT_OF_SERVICE',
        message: 'room is out of order or out of service during requested stay'
      });
    }

    // PRE-CHECKIN MANDATORY GATE: Guest Phone and Guest Identity (KTP)
    if (!req.body?.force && !req.body?.override_guest_identity) {
      let hasPhone = Boolean(current.guest_phone && String(current.guest_phone).trim().length > 0);
      let hasIdentity = Boolean(
        current.has_valid_identity ||
        (current.ktp_path && String(current.ktp_path).trim().length > 0) ||
        (current.identity_number && String(current.identity_number).trim().length > 0)
      );

      if (!hasPhone || !hasIdentity) {
        const linkedGuestRes = await client.query(
          `SELECT g.phone, g.identity_number, g.identity_path, g.has_valid_identity
           FROM reservation_guests rg
           JOIN guests g ON rg.guest_id = g.id
           WHERE rg.reservation_id = $1 AND rg.role = 'PRIMARY_GUEST'
           LIMIT 1`,
          [reservationId]
        ).catch(() => ({ rowCount: 0, rows: [] as any[] }));

        if (hasRows(linkedGuestRes)) {
          const g = linkedGuestRes.rows[0];
          if (!hasPhone && g.phone && String(g.phone).trim().length > 0) {
            hasPhone = true;
          }
          if (!hasIdentity && (g.has_valid_identity || (g.identity_path && g.identity_path.trim().length > 0) || (g.identity_number && g.identity_number.trim().length > 0))) {
            hasIdentity = true;
          }
        }
      }

      if (!hasPhone || !hasIdentity) {
        await client.query('ROLLBACK');
        const missingItems: string[] = [];
        if (!hasPhone) missingItems.push('Nomor Telepon Tamu');
        if (!hasIdentity) missingItems.push('Dokumen Identitas (KTP / NIK)');

        return res.status(400).json({
          status: 'ERROR',
          code: 'CHECKIN_REQUIREMENTS_NOT_MET',
          message: `Check-in gagal: ${missingItems.join(' dan ')} wajib dilengkapi sebelum melakukan check-in.`,
          missing_fields: {
            phone: !hasPhone,
            identity: !hasIdentity
          }
        });
      }
    }

    // TURNOVER-1: Check-in safety gate (outgoing checked-in guest & room physical readiness)
    if (!req.body?.override_housekeeping && !req.body?.force) {
      await assertCheckInEligible(client, roomId, reservationId);
    }

    // PRECHECKIN-GATE-1B: Canonical financial eligibility check (backend-authoritative)
    // This runs INSIDE the transaction after reservation lock to prevent TOCTOU races.
    const precheckinResult = await evaluatePreCheckinEligibility(client, propertyId, reservationId);
    const allowUnpaidCheckin = req.body?.allow_unpaid_checkin === true || req.body?.allow_unpaid_checkin === 'true';
    const effectiveMissing = allowUnpaidCheckin
      ? precheckinResult.missing.filter(
          (m: any) => m.code !== 'PAYMENT_MISSING' && m.code !== 'PAYMENT_EVIDENCE_MISSING'
        )
      : precheckinResult.missing;
    const effectiveEligible = allowUnpaidCheckin
      ? Boolean(
          precheckinResult.guest_name_ok &&
            precheckinResult.guest_phone_ok &&
            precheckinResult.identity_ok &&
            precheckinResult.guarantee_ok &&
            precheckinResult.room_ready_ok &&
            effectiveMissing.length === 0
        )
      : precheckinResult.eligible;

    if (!effectiveEligible) {
      await client.query('ROLLBACK');
      // Determine primary failure reason for response
      const paymentMissing = effectiveMissing.some((m: any) => m.code === 'PAYMENT_MISSING');
      const evidenceMissing = effectiveMissing.some((m: any) => m.code === 'PAYMENT_EVIDENCE_MISSING');
      const guaranteeMissing = effectiveMissing.some((m: any) => m.code === 'GUARANTEE_MISSING');

      if (paymentMissing) {
        return res.status(409).json({
          status: 'ERROR',
          code: 'PAYMENT_REQUIRED',
          message: 'Pembayaran belum lunas. Silakan selesaikan pembayaran sebelum check-in.'
        });
      }
      if (evidenceMissing) {
        return res.status(409).json({
          status: 'ERROR',
          code: 'PAYMENT_EVIDENCE_REQUIRED',
          message: 'Bukti pembayaran belum tersedia. Silakan unggah bukti pembayaran.'
        });
      }
      if (guaranteeMissing) {
        return res.status(409).json({
          status: 'ERROR',
          code: 'GUARANTEE_REQUIRED',
          message: 'Jaminan belum ditambahkan. Silakan tambahkan jaminan sebelum check-in.'
        });
      }
      // Fallback for other missing requirements
      const missingMessages = effectiveMissing.map((m: any) => m.label).join(', ');
      return res.status(409).json({
        status: 'ERROR',
        code: 'PRECHECKIN_NOT_ELIGIBLE',
        message: `Check-in gagal: ${missingMessages}`
      });
    }

    const wasAlreadyCheckedIn = String(current.status || '').toUpperCase() === 'CHECKED_IN';
    const nextStatus = 'CHECKED_IN';
    const updated = await client.query(
      `UPDATE reservations
       SET status = $1, stay_status = 'IN_HOUSE', checked_in_at = COALESCE(checked_in_at, NOW())
       WHERE id = $2
       RETURNING *`,
      [nextStatus, reservationId]
    );

    await client.query(
      'UPDATE rooms SET status = $1 WHERE id = $2',
      ['OCCUPIED_CLEAN', roomId]
    );

    const checkinActor = resolveAuditActorName(req);
    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      ['PMS', 'CHECK_IN', 'RESERVATION', reservationId, JSON.stringify({ ...withReservationHotelDates(updated.rows[0]), ...(checkinActor ? { actor: checkinActor, actor_name_snapshot: checkinActor } : {}) }), req.headers['x-correlation-id'] || null, propertyId]
    );

    await client.query('COMMIT');
    // Trigger automated welcome & room menu message via WhatsApp Gateway if configured (only on first transition to CHECKED_IN)
    if (!wasAlreadyCheckedIn) {
      setImmediate(() => {
        triggerAutoCheckinWelcomeIfEnabled(pool, propertyId, reservationId).catch((err) => {
          console.error('[checkinHandler] Failed to trigger auto checkin welcome WA message:', err);
        });
      });
    }
    try {
      await syncReservationBreakfastInventoryDeduction(pool, reservationId, propertyId, checkinActor || 'FO_CHECKIN');
    } catch (_bfErr) {
      // Non-blocking BOM deduction after commit
    }
    broadcastEvent('ReservationCheckedIn', {
      reservation_id: reservationId,
      room_id: roomId,
      guest_name: current.guest_name,
      checked_in_at: new Date().toISOString(),
      timestamp: new Date().toISOString()
    }, propertyId);

    const canonicalDto = await getCanonicalReservationDto(pool, reservationId);
    res.json({ status: 'SUCCESS', data: canonicalDto || withReservationHotelDates(updated.rows[0]) });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ status: 'ERROR', code: err.code, message: err.message });
    }
    if (isRoomOverlapViolation(err)) {
      return sendRoomOverlapConflict(res);
    }
    res.status(500).json({ status: 'ERROR', message: err.message });
  } finally {
    client.release();
  }
});

app.post('/api/reservations/:id/checkout', createReservationCheckoutHandler({
  pool,
  connect: () => pool.connect(),
  release: (client) => client.release(),
  assertPropertyId,
  assertPropertyExists,
  assertReservationBelongsToProperty,
  isFeatureEnabled,
  getPropertyHousekeepingSettings,
  ensureCheckoutRoomCleaningTask,
  getHeldIdentityCustodyForCheckout,
  recalculateReservationFinancials,
  calculateHotelCollectibleBalance,
  releaseReservationInventoryForCheckout,
  broadcastEvent,
  getCanonicalReservationDto,
  buildBookingChildStatusSummary,
  deriveBookingLifecycleStatus,
  buildBookingCompletionAuditPayload,
  withReservationHotelDates,
}));

app.post('/api/reservations/:id/payments', handlePaymentUpload, async (req: any, res: any) => {
  const reservationId = Number(req.params.id);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
  }

  const { property_id: propertyIdRaw, amount, payment_method, reference_code, transaction_type, evidence_type, evidence_note } = req.body;

  if (['DEPOSIT', 'DEPOSIT_REFUND'].includes(String(transaction_type || '').toUpperCase())) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'DEPOSIT_ENDPOINT_REQUIRED',
      message: 'Deposit cash movements must use the canonical deposit endpoints.'
    });
  }

  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  const paymentAmount = Number(amount);
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'amount must be greater than zero' });
  }
  if (!Number.isInteger(paymentAmount)) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'amount must be an integer (IDR currency does not support decimal amounts)' });
  }

  // Front Office HTTP endpoint unconditionally requires evidence:
  // External callers cannot bypass this via any body parameter, header, or query parameter.
  if (!req.file) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'PAYMENT_EVIDENCE_REQUIRED',
      message: 'Bukti pembayaran wajib dilampirkan untuk penerimaan pembayaran Front Office'
    });
  }

  try {
    const result = await createPaymentCore(pool, {
      propertyId,
      reservationId,
      amount: paymentAmount,
      paymentMethod: payment_method || 'CASH',
      referenceCode: reference_code || `TXN-${Date.now()}`,
      transactionType: transaction_type || 'PAYMENT',
      requireEvidence: true,
      file: req.file ? {
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        originalname: req.file.originalname,
        size: req.file.size
      } : null,
      evidenceType: evidence_type,
      evidenceNote: evidence_note || req.body.note || null,
      actorUserId: req.body.actor_user_id || req.body.actor_id || req.user?.id || null,
      actorNameSnapshot: req.body.actor_name_snapshot || req.body.actor_name || req.body.created_by || resolveAuditActorName(req) || null,
      actorRoleSnapshot: req.body.actor_role_snapshot || req.body.actor_role || req.user?.role || null,
      correlationId: req.body.correlation_id || req.headers['x-correlation-id'] || null
    });

    return res.status(200).json({
      status: 'SUCCESS',
      data: {
        payment: result.payment,
        reservation: withReservationHotelDates(result.reservation),
        evidence: result.evidence
      }
    });
  } catch (err: any) {
    if (err?.statusCode) {
      const resp: any = { status: 'ERROR', code: err.code, message: err.message };
      if (err.details) resp.details = err.details;
      return res.status(err.statusCode).json(resp);
    }
    const message = String(err?.message || err);
    return res.status(500).json({ status: 'ERROR', message });
  }
});

app.post('/api/reservations/:id/group-payments', handlePaymentUpload, async (req: any, res: any) => {
  const reservationId = Number(req.params.id);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'ID reservasi tidak valid' });
  }

  const { property_id: propertyIdRaw, amount, payment_method, reference_code, evidence_type, evidence_note } = req.body;
  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id wajib diisi' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id tidak valid' });
  }

  const paymentAmount = Math.round(Number(amount));
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'Nominal pembayaran harus lebih dari 0' });
  }

  if (!req.file) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'PAYMENT_EVIDENCE_REQUIRED',
      message: 'Bukti pembayaran wajib dilampirkan untuk pembayaran grup Front Office'
    });
  }

  const fileValidation = validateEvidenceUpload(req.file);
  if (!fileValidation.valid) {
    return res.status(400).json({
      status: 'ERROR',
      code: fileValidation.code || 'INVALID_FILE',
      message: fileValidation.error || 'File bukti pembayaran tidak valid'
    });
  }

  const actor = req.body.actor_name_snapshot || req.body.actor_name || req.body.created_by || resolveAuditActorName(req) || 'Front Office';
  const actorId = req.body.actor_user_id || req.body.actor_id || req.user?.id || null;
  const role = req.body.actor_role_snapshot || req.body.actor_role || req.user?.role || null;
  const chosenMethod = String(payment_method || 'CASH').trim().toUpperCase();

  let savedStorageKey: string | null = null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const resRow = await client.query(
      `SELECT r.id, r.booking_id, b.property_id, b.bid
         FROM reservations r
         JOIN bookings b ON b.id = r.booking_id
        WHERE r.id = $1
        FOR UPDATE OF r`,
      [reservationId]
    );
    if ((resRow.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', code: 'RESERVATION_NOT_FOUND', message: 'Reservasi tidak ditemukan' });
    }
    const bookingId = Number(resRow.rows[0].booking_id);
    const bookingPropId = Number(resRow.rows[0].property_id);
    if (bookingPropId !== propertyId) {
      await client.query('ROLLBACK');
      return res.status(403).json({ status: 'ERROR', code: 'CROSS_PROPERTY_RESERVATION', message: 'Reservasi bukan milik properti ini' });
    }

    // Ensure all active child reservations in this booking have up-to-date total_price before group payment allocation
    const sibsRes = await client.query(
      `SELECT id FROM reservations
        WHERE booking_id = $1 AND status NOT IN ('CANCELLED')
        ORDER BY stay_sequence ASC, id ASC`,
      [bookingId]
    );
    for (const sRow of sibsRes.rows) {
      await recalculateReservationFinancials(client, Number(sRow.id), propertyId);
    }

    const groupResult = await createBookingGroupPaymentWithAllocations(client, {
      propertyId,
      bookingId,
      amount: paymentAmount,
      paymentMethod: chosenMethod,
      referenceCode: reference_code || `GRP-PAY-${bookingId}-${Date.now()}`,
      createdBy: String(actor),
      description: `Pembayaran grup (${chosenMethod})`
    });

    const savedEvidence = await saveEvidenceFile(propertyId, req.file);
    savedStorageKey = savedEvidence.storageKey;

    const firstAllocResId = groupResult.allocations.find((a) => a.allocatedAmount > 0)?.reservationId || reservationId;
    const defaultEvType = chosenMethod.includes('TRANSFER')
      ? 'BANK_TRANSFER'
      : chosenMethod === 'QRIS'
        ? 'QRIS_RECEIPT'
        : chosenMethod.includes('CARD')
          ? 'EDC_SLIP'
          : 'CASH_RECEIPT';
    const evType = evidence_type || defaultEvType;

    const evInsert = await client.query(
      `INSERT INTO payment_evidences (
         property_id, reservation_id, payment_transaction_id,
         evidence_type, storage_key, original_filename,
         mime_type, file_size_bytes, note, is_active,
         uploaded_by_user_id, uploaded_by_name_snapshot, uploaded_by_role_snapshot, uploaded_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, $10, $11, $12, CURRENT_TIMESTAMP)
       RETURNING *`,
      [
        propertyId,
        firstAllocResId,
        groupResult.parentPayment.id,
        evType,
        savedEvidence.storageKey,
        req.file.originalname,
        req.file.mimetype,
        savedEvidence.fileSizeBytes,
        evidence_note || req.body.note || `Bukti pembayaran grup ${resRow.rows[0].bid || `#${bookingId}`}`,
        actorId,
        actor,
        role
      ]
    );

    await client.query('COMMIT');
    return res.status(200).json({
      status: 'SUCCESS',
      data: {
        parent_payment: groupResult.parentPayment,
        allocations: groupResult.allocations,
        recalculated_reservations: groupResult.recalculatedReservations,
        evidence: toEvidenceMetadata(evInsert.rows[0])
      }
    });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (savedStorageKey) {
      await deleteEvidenceFile(savedStorageKey).catch(() => {});
    }
    const statusCode = err?.code === 'OVERPAYMENT_NOT_ALLOWED' ? 400 : (err?.statusCode || 500);
    return res.status(statusCode).json({
      status: 'ERROR',
      code: err?.code || 'GROUP_PAYMENT_ERROR',
      message: err?.message || 'Gagal mencatat pembayaran grup',
      details: err?.details
    });
  } finally {
    client.release();
  }
});

app.post('/api/reservations/:id/payments/:paymentId/correct', handlePaymentUpload, async (req: any, res: any) => {
  const reservationId = Number(req.params.id);
  const paymentId = Number(req.params.paymentId);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
  }
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid payment id' });
  }

  const { property_id: propertyIdRaw, amount, payment_method, reason_code, reason_text, evidence_type, evidence_note } = req.body;

  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  const correctedAmount = Number(amount);
  if (!Number.isFinite(correctedAmount) || correctedAmount <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'amount must be greater than zero' });
  }
  if (!Number.isInteger(correctedAmount)) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'amount must be an integer (IDR currency does not support decimal amounts)' });
  }

  const allowedReasons = ['WRONG_AMOUNT', 'WRONG_PAYMENT_METHOD', 'DUPLICATE_ENTRY', 'PAYMENT_CANCELLED', 'OTHER'];
  if (!reason_code || !allowedReasons.includes(String(reason_code))) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'VALIDATION_ERROR',
      message: 'reason_code is required and must be one of: WRONG_AMOUNT, WRONG_PAYMENT_METHOD, DUPLICATE_ENTRY, PAYMENT_CANCELLED, OTHER'
    });
  }

  if (reason_code === 'OTHER' && (!reason_text || String(reason_text).trim() === '')) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'VALIDATION_ERROR',
      message: 'reason_text is required when reason_code is OTHER'
    });
  }

  // Mandatory replacement evidence gate on Front Office correction:
  // A replacement money-in transaction MUST be accompanied by a fresh evidence file.
  // External clients cannot bypass this via any body parameter, header, or query parameter.
  if (!req.file) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'PAYMENT_EVIDENCE_REQUIRED',
      message: 'Bukti pembayaran baru wajib dilampirkan untuk koreksi pembayaran Front Office'
    });
  }

  const fileValidation = validateEvidenceUpload(req.file);
  if (!fileValidation.valid) {
    return res.status(400).json({
      status: 'ERROR',
      code: fileValidation.code || 'INVALID_FILE',
      message: fileValidation.error || 'File bukti pembayaran tidak valid'
    });
  }

  const actor = req.body.actor_name_snapshot || req.body.actor_name || req.body.created_by || null;
  const actorId = req.body.actor_user_id || req.body.actor_id || null;
  const role = req.body.actor_role_snapshot || req.body.actor_role || null;
  const correlationId = req.body.correlation_id || req.headers['x-correlation-id'] || `corr_pay_corr_${paymentId}_${Date.now()}`;

  let savedStorageKey: string | null = null;
  const client = await pool.connect();
  try {
    const propCheck = await client.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    await client.query('BEGIN');

    const reservation = await client.query(`
      SELECT
        r.id,
        r.total_price,
        r.amount_paid,
        r.payment_status,
        r.booking_id,
        b.property_id AS booking_property_id
      FROM reservations r
      LEFT JOIN bookings b ON b.id = r.booking_id
      WHERE r.id = $1
      FOR UPDATE OF r
    `, [reservationId]);

    if (!hasRows(reservation)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', code: 'RESERVATION_NOT_FOUND', message: 'reservation not found' });
    }

    const bookingPropertyId = reservation.rows[0].booking_property_id;
    if (bookingPropertyId === null || bookingPropertyId === undefined) {
      await client.query('ROLLBACK');
      return res.status(422).json({ status: 'ERROR', code: 'RESERVATION_INTEGRITY_ERROR', message: 'Reservation lacks authoritative booking property ownership' });
    }

    if (Number(bookingPropertyId) !== propertyId) {
      await client.query('ROLLBACK');
      return res.status(403).json({ status: 'ERROR', code: 'CROSS_PROPERTY_RESERVATION', message: 'Reservation belongs to a different property' });
    }

    const paymentRes = await client.query(
      `SELECT * FROM payment_transactions WHERE id = $1 AND reservation_id = $2 FOR UPDATE`,
      [paymentId, reservationId]
    );

    if (!hasRows(paymentRes)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', code: 'PAYMENT_NOT_FOUND', message: 'payment transaction not found' });
    }

    const originalPayment = paymentRes.rows[0];
    if (['DEPOSIT', 'DEPOSIT_REFUND'].includes(String(originalPayment.transaction_type || '').toUpperCase())) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        code: 'DEPOSIT_CANONICAL_OPERATION_REQUIRED',
        message: 'Deposit cash movements must be corrected through the canonical deposit lifecycle.'
      });
    }
    if (originalPayment.status === 'CORRECTED' || originalPayment.status === 'VOIDED' || originalPayment.transaction_type === 'REVERSAL') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        code: 'PAYMENT_ALREADY_REVERSED',
        message: 'Payment has already been corrected or voided, or is a reversal transaction'
      });
    }

    const oldAmount = Math.round(Number(originalPayment.amount || 0));
    const canonicalBefore = await calculateReservationFinancials(client, reservationId, propertyId);
    const totalPrice = canonicalBefore.total_price;
    const currentPaid = canonicalBefore.amount_paid;
    const currentAppliedDeposit = canonicalBefore.applied_deposit;

    const resultingPaid = Math.max(0, currentPaid - oldAmount) + correctedAmount;
    const resultingEffectiveSettlement = resultingPaid + currentAppliedDeposit;
    if (resultingEffectiveSettlement > totalPrice) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        status: 'ERROR',
        code: 'OVERPAYMENT_NOT_ALLOWED',
        message: 'Nominal koreksi melebihi total tagihan reservasi',
        details: {
          corrected_amount: correctedAmount,
          resulting_paid: resultingPaid,
          applied_deposit: currentAppliedDeposit,
          total_price: totalPrice,
          maximum_allowed_payment: totalPrice - currentAppliedDeposit - Math.max(0, currentPaid - oldAmount)
        }
      });
    }

    // 1. Mark original payment as CORRECTED
    await client.query(
      `UPDATE payment_transactions SET status = 'CORRECTED' WHERE id = $1`,
      [paymentId]
    );

    const bookingId = reservation.rows[0].booking_id ? Number(reservation.rows[0].booking_id) : null;

    // 2. Insert compensating REVERSAL
    const reversal = await client.query(
      `INSERT INTO payment_transactions (
        reservation_id, transaction_type, amount, payment_method, reference_code,
        status, reference_payment_id, correction_group_id, reason_code, reason_text, created_by,
        booking_id, scope
      ) VALUES (
        $1, 'REVERSAL', $2, $3, $4,
        'SUCCESS', $5, $6, $7, $8, $9,
        $10, 'ROOM_RESERVATION'
      ) RETURNING *`,
      [
        reservationId,
        oldAmount,
        originalPayment.payment_method || 'CASH',
        `REV-${paymentId}-${Date.now()}`,
        paymentId,
        correlationId,
        reason_code,
        reason_text || null,
        actor,
        bookingId
      ]
    );

    // 3. Insert replacement CORRECTION_REPLACEMENT
    const chosenMethod = payment_method || originalPayment.payment_method || 'CASH';
    const replacement = await client.query(
      `INSERT INTO payment_transactions (
        reservation_id, transaction_type, amount, payment_method, reference_code,
        status, reference_payment_id, correction_group_id, reason_code, reason_text, created_by,
        booking_id, scope
      ) VALUES (
        $1, 'CORRECTION_REPLACEMENT', $2, $3, $4,
        'SUCCESS', $5, $6, $7, $8, $9,
        $10, 'ROOM_RESERVATION'
      ) RETURNING *`,
      [
        reservationId,
        correctedAmount,
        chosenMethod,
        `REPL-${paymentId}-${Date.now()}`,
        paymentId,
        correlationId,
        reason_code,
        reason_text || null,
        actor,
        bookingId
      ]
    );
    const replacementRow = replacement.rows[0];

    // 4. Save replacement evidence file to private storage and insert evidence record
    const savedEvidence = await saveEvidenceFile(propertyId, req.file);
    savedStorageKey = savedEvidence.storageKey;

    const defaultEvType = chosenMethod === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : chosenMethod === 'QRIS' ? 'QRIS_RECEIPT' : chosenMethod === 'CARD' ? 'EDC_SLIP' : 'CASH_RECEIPT';
    const evType = evidence_type || defaultEvType;
    const evInsert = await client.query(
      `INSERT INTO payment_evidences (
         property_id, reservation_id, payment_transaction_id,
         evidence_type, storage_key, original_filename,
         mime_type, file_size_bytes, note, is_active,
         uploaded_by_user_id, uploaded_by_name_snapshot, uploaded_by_role_snapshot, uploaded_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, $10, $11, $12, CURRENT_TIMESTAMP)
       RETURNING *`,
      [
        propertyId,
        reservationId,
        replacementRow.id,
        evType,
        savedEvidence.storageKey,
        req.file.originalname,
        req.file.mimetype,
        savedEvidence.fileSizeBytes,
        evidence_note || req.body.note || `Bukti pembayaran koreksi #${paymentId}`,
        actorId,
        actor,
        role
      ]
    );
    const replacementEvidenceRow = evInsert.rows[0];

    const evidenceAuditPayload = {
      event: 'PAYMENT_EVIDENCE_UPLOADED',
      evidence_id: replacementEvidenceRow.id,
      payment_transaction_id: replacementRow.id,
      reservation_id: reservationId,
      property_id: propertyId,
      evidence_type: evType,
      original_filename: req.file.originalname,
      mime_type: req.file.mimetype,
      file_size_bytes: savedEvidence.fileSizeBytes,
      actor_user_id: actorId,
      actor_name_snapshot: actor,
      actor_role_snapshot: role,
      correlation_id: correlationId,
      timestamp: new Date().toISOString()
    };
    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ('PAYMENT', 'PAYMENT_EVIDENCE_UPLOADED', 'RESERVATION', $1, $2, $3, $4)`,
      [String(reservationId), JSON.stringify(evidenceAuditPayload), correlationId, propertyId]
    );

    // 5. Folio entries (reversal DEBIT + replacement CREDIT)
    await client.query(
      `INSERT INTO folio_entries (reservation_id, property_id, entry_type, description, amount, direction)
       VALUES ($1, $2, 'PAYMENT_REVERSAL', $3, $4, 'DEBIT')`,
      [reservationId, propertyId, `Pembatalan pembayaran #${paymentId} (koreksi)`, oldAmount]
    );

    await client.query(
      `INSERT INTO folio_entries (reservation_id, property_id, entry_type, description, amount, direction)
       VALUES ($1, $2, 'PAYMENT', $3, $4, 'CREDIT')`,
      [reservationId, propertyId, `Pembayaran pengganti (koreksi #${paymentId})`, correctedAmount]
    );

    // 6. Update reservation via canonical financial recalculation
    const recalcAfterCorrect = await recalculateReservationFinancials(client, reservationId, propertyId);
    const updated = { rows: [recalcAfterCorrect.reservation] };

    // 7. Audit log
    const auditPayload = {
      event: 'PAYMENT_CORRECTED',
      property_id: propertyId,
      reservation_id: reservationId,
      payment_id: paymentId,
      original_payment_id: paymentId,
      reversal_payment_id: reversal.rows[0].id,
      replacement_payment_id: replacementRow.id,
      old_amount: oldAmount,
      new_amount: correctedAmount,
      old_payment_method: originalPayment.payment_method,
      new_payment_method: chosenMethod,
      reason_code: reason_code,
      reason_text: reason_text || null,
      actor_user_id: actorId,
      actor_id: actorId,
      actor_name_snapshot: actor,
      actor_name: actor,
      actor_role_snapshot: role,
      actor_role: role,
      correlation_id: correlationId,
      has_replacement_evidence: !!replacementEvidenceRow,
      replacement_evidence_id: replacementEvidenceRow ? replacementEvidenceRow.id : null,
      created_at: new Date().toISOString(),
      timestamp: new Date().toISOString()
    };
    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ('PAYMENT', 'PAYMENT_CORRECTED', 'RESERVATION', $1, $2, $3, $4)`,
      [String(reservationId), JSON.stringify(auditPayload), correlationId, propertyId]
    );

    await client.query('COMMIT');
    res.json({
      status: 'SUCCESS',
      data: {
        original_payment_id: paymentId,
        reversal: reversal.rows[0],
        replacement: replacementRow,
        reservation: withReservationHotelDates(updated.rows[0]),
        replacement_evidence: replacementEvidenceRow ? toEvidenceMetadata(replacementEvidenceRow) : null
      }
    });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (savedStorageKey) {
      await deleteEvidenceFile(savedStorageKey).catch(() => {});
    }
    res.status(500).json({ status: 'ERROR', message: err.message });
  } finally {
    client.release();
  }
});

app.post('/api/reservations/:id/payments/:paymentId/void', async (req, res) => {
  const reservationId = Number(req.params.id);
  const paymentId = Number(req.params.paymentId);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
  }
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid payment id' });
  }

  const { property_id: propertyIdRaw, reason_code, reason_text, actor_name, actor_id, actor_role } = req.body;

  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  const allowedReasons = ['WRONG_AMOUNT', 'WRONG_PAYMENT_METHOD', 'DUPLICATE_ENTRY', 'PAYMENT_CANCELLED', 'OTHER'];
  if (!reason_code || !allowedReasons.includes(String(reason_code))) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'VALIDATION_ERROR',
      message: 'reason_code is required and must be one of: WRONG_AMOUNT, WRONG_PAYMENT_METHOD, DUPLICATE_ENTRY, PAYMENT_CANCELLED, OTHER'
    });
  }

  if (reason_code === 'OTHER' && (!reason_text || String(reason_text).trim() === '')) {
    return res.status(400).json({
      status: 'ERROR',
      code: 'VALIDATION_ERROR',
      message: 'reason_text is required when reason_code is OTHER'
    });
  }

  const actor = req.body.actor_name_snapshot || req.body.actor_name || req.body.created_by || null;
  const actorId = req.body.actor_user_id || req.body.actor_id || null;
  const role = req.body.actor_role_snapshot || req.body.actor_role || null;
  const correlationId = req.body.correlation_id || req.headers['x-correlation-id'] || `corr_pay_void_${paymentId}_${Date.now()}`;

  const client = await pool.connect();
  try {
    const propCheck = await client.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    await client.query('BEGIN');

    const reservation = await client.query(`
      SELECT
        r.id,
        r.total_price,
        r.amount_paid,
        r.payment_status,
        r.booking_id,
        b.property_id AS booking_property_id
      FROM reservations r
      LEFT JOIN bookings b ON b.id = r.booking_id
      WHERE r.id = $1
      FOR UPDATE OF r
    `, [reservationId]);

    if (!hasRows(reservation)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', code: 'RESERVATION_NOT_FOUND', message: 'reservation not found' });
    }

    const bookingPropertyId = reservation.rows[0].booking_property_id;
    if (bookingPropertyId === null || bookingPropertyId === undefined) {
      await client.query('ROLLBACK');
      return res.status(422).json({ status: 'ERROR', code: 'RESERVATION_INTEGRITY_ERROR', message: 'Reservation lacks authoritative booking property ownership' });
    }

    if (Number(bookingPropertyId) !== propertyId) {
      await client.query('ROLLBACK');
      return res.status(403).json({ status: 'ERROR', code: 'CROSS_PROPERTY_RESERVATION', message: 'Reservation belongs to a different property' });
    }

    const paymentRes = await client.query(
      `SELECT * FROM payment_transactions WHERE id = $1 AND reservation_id = $2 FOR UPDATE`,
      [paymentId, reservationId]
    );

    if (!hasRows(paymentRes)) {
      await client.query('ROLLBACK');
      return res.status(404).json({ status: 'ERROR', code: 'PAYMENT_NOT_FOUND', message: 'payment transaction not found' });
    }

    const originalPayment = paymentRes.rows[0];
    if (['DEPOSIT', 'DEPOSIT_REFUND'].includes(String(originalPayment.transaction_type || '').toUpperCase())) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        code: 'DEPOSIT_CANONICAL_OPERATION_REQUIRED',
        message: 'Deposit cash movements must be voided through the canonical deposit lifecycle.'
      });
    }
    if (originalPayment.status === 'CORRECTED' || originalPayment.status === 'VOIDED' || originalPayment.transaction_type === 'REVERSAL') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        status: 'ERROR',
        code: 'PAYMENT_ALREADY_REVERSED',
        message: 'Payment has already been corrected or voided, or is a reversal transaction'
      });
    }

    const oldAmount = Math.round(Number(originalPayment.amount || 0));

    // 1. Mark original payment as VOIDED
    await client.query(
      `UPDATE payment_transactions SET status = 'VOIDED' WHERE id = $1`,
      [paymentId]
    );

    const bookingId = reservation.rows[0].booking_id ? Number(reservation.rows[0].booking_id) : null;

    // 2. Insert compensating REVERSAL
    const reversal = await client.query(
      `INSERT INTO payment_transactions (
        reservation_id, transaction_type, amount, payment_method, reference_code,
        status, reference_payment_id, correction_group_id, reason_code, reason_text, created_by,
        booking_id, scope
      ) VALUES (
        $1, 'REVERSAL', $2, $3, $4,
        'SUCCESS', $5, $6, $7, $8, $9,
        $10, 'ROOM_RESERVATION'
      ) RETURNING *`,
      [
        reservationId,
        oldAmount,
        originalPayment.payment_method || 'CASH',
        `REV-${paymentId}-${Date.now()}`,
        paymentId,
        correlationId,
        reason_code,
        reason_text || null,
        actor,
        bookingId
      ]
    );

    // 3. Folio entry (reversal DEBIT)
    await client.query(
      `INSERT INTO folio_entries (reservation_id, property_id, entry_type, description, amount, direction)
       VALUES ($1, $2, 'PAYMENT_VOID', $3, $4, 'DEBIT')`,
      [reservationId, propertyId, `Pembatalan pembayaran #${paymentId}`, oldAmount]
    );

    // 4. Update reservation via canonical financial recalculation
    const recalcAfterVoid = await recalculateReservationFinancials(client, reservationId, propertyId);
    const updated = { rows: [recalcAfterVoid.reservation] };

    // 5. Audit log
    const auditPayload = {
      event: 'PAYMENT_VOIDED',
      property_id: propertyId,
      reservation_id: reservationId,
      payment_id: paymentId,
      original_payment_id: paymentId,
      reversal_payment_id: reversal.rows[0].id,
      amount: oldAmount,
      payment_method: originalPayment.payment_method,
      reason_code: reason_code,
      reason_text: reason_text || null,
      actor_user_id: actorId,
      actor_id: actorId,
      actor_name_snapshot: actor,
      actor_name: actor,
      actor_role_snapshot: role,
      actor_role: role,
      correlation_id: correlationId,
      created_at: new Date().toISOString(),
      timestamp: new Date().toISOString()
    };
    await client.query(
      `INSERT INTO audit_logs (module, action, entity, record_id, new_value, correlation_id, property_id)
       VALUES ('PAYMENT', 'PAYMENT_VOIDED', 'RESERVATION', $1, $2, $3, $4)`,
      [String(reservationId), JSON.stringify(auditPayload), correlationId, propertyId]
    );

    await client.query('COMMIT');
    res.json({
      status: 'SUCCESS',
      data: {
        original_payment_id: paymentId,
        reversal: reversal.rows[0],
        reservation: withReservationHotelDates(updated.rows[0])
      }
    });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ status: 'ERROR', message: err.message });
  } finally {
    client.release();
  }
});

app.get('/api/reservations/:id/folio', async (req, res) => {
  const reservationId = Number(req.params.id);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
  }

  const propertyIdRaw = req.query.property_id;
  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  try {
    const propCheck = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
    if ((propCheck.rowCount ?? 0) === 0) {
      return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
    }

    const reservation = await pool.query(`
      SELECT
        r.*,
        r.id as reservation_id,
        r.booking_number as legacy_booking_number,
        b.bid,
        b.id as booking_id_value,
        b.property_id as booking_property_id,
        b.payment_responsibility,
        b.global_discount_type,
        b.global_discount_value,
        b.global_discount_amount,
        b.global_discount_reason
      FROM reservations r
      LEFT JOIN bookings b ON b.id = r.booking_id
      WHERE r.id = $1
    `, [reservationId]);

    if (!hasRows(reservation)) {
      return res.status(404).json({ status: 'ERROR', code: 'RESERVATION_NOT_FOUND', message: 'reservation not found' });
    }

    const bookingPropertyId = reservation.rows[0].booking_property_id;
    if (bookingPropertyId === null || bookingPropertyId === undefined) {
      return res.status(422).json({ status: 'ERROR', code: 'RESERVATION_INTEGRITY_ERROR', message: 'Reservation lacks authoritative booking property ownership' });
    }

    if (Number(bookingPropertyId) !== propertyId) {
      return res.status(403).json({ status: 'ERROR', code: 'CROSS_PROPERTY_RESERVATION', message: 'Reservation belongs to a different property' });
    }

    const payments = await pool.query(
      `SELECT id, reservation_id, transaction_type, amount, payment_method, reference_code, status,
              reference_payment_id, correction_group_id, reason_code, reason_text,
              created_by, created_at, booking_id, scope, property_id
       FROM payment_transactions
       WHERE reservation_id = $1
         AND scope = 'ROOM_RESERVATION'
         AND (property_id = $2 OR property_id IS NULL)
         AND transaction_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')
       UNION ALL
       SELECT pt.id, pt.reservation_id, pt.transaction_type, pa.allocated_amount AS amount,
              pt.payment_method, pt.reference_code, pt.status,
              pt.reference_payment_id, pt.correction_group_id, pt.reason_code, pt.reason_text,
              pt.created_by, pt.created_at, pt.booking_id, pt.scope, pt.property_id
       FROM payment_transactions pt
       JOIN payment_allocations pa ON pa.payment_transaction_id = pt.id
       WHERE pt.scope = 'BOOKING_GROUP'
         AND pt.property_id = $2
         AND pa.reservation_id = $1
         AND pa.property_id = $2
         AND pa.status = 'ACTIVE'
         AND pt.transaction_type IN ('PAYMENT', 'CORRECTION_REPLACEMENT')
       ORDER BY id DESC`,
      [reservationId, propertyId]
    );
    const folio = await pool.query(
      `SELECT * FROM folio_entries
       WHERE reservation_id = $1
         AND COALESCE(is_voided, FALSE) = FALSE
         AND COALESCE(status, 'POSTED') NOT IN ('VOIDED', 'REVERSED')
         AND COALESCE(entry_type, '') <> 'REVERSAL'
       ORDER BY id DESC`,
      [reservationId]
    );
    const evidences = await pool.query(
      `SELECT pe.* FROM payment_evidences pe
       WHERE pe.property_id = $2
         AND (
           pe.reservation_id = $1
           OR EXISTS (
             SELECT 1
             FROM payment_allocations pa
             JOIN payment_transactions pt ON pt.id = pa.payment_transaction_id
             WHERE pa.payment_transaction_id = pe.payment_transaction_id
               AND pa.reservation_id = $1
               AND pa.status = 'ACTIVE'
               AND pt.scope = 'BOOKING_GROUP'
               AND pt.property_id = $2
           )
         )
       ORDER BY pe.id DESC`,
      [reservationId, propertyId]
    );

    // Read-only authoritative financial calculation for this reservation.
    const folioFinancial = await calculateReservationFinancials(pool, reservationId, propertyId);
    const authoritativeRemainingBalance = Number.isFinite(folioFinancial?.remaining_balance)
      ? Number(folioFinancial.remaining_balance)
      : null;

    const hotelCollectible = await calculateHotelCollectibleBalance(
      pool,
      reservationId,
      propertyId,
      reservation.rows[0].payment_responsibility,
      folioFinancial
    );

    const reservationDto = withReservationHotelDates(reservation.rows[0]);
    if (folioFinancial && Number.isFinite(folioFinancial.total_price)) {
      reservationDto.total_price = Number(folioFinancial.total_price).toFixed(2);
      reservationDto.amount_paid = Number(folioFinancial.amount_paid).toFixed(2);
      reservationDto.applied_deposit = Number(folioFinancial.applied_deposit).toFixed(2);
      reservationDto.remaining_balance = Number(folioFinancial.remaining_balance).toFixed(2);
      reservationDto.payment_status = folioFinancial.payment_status;
    }

    res.json({
      status: 'OK',
      data: {
        reservation: reservationDto,
        payments: payments.rows,
        folio: folio.rows,
        entries: folio.rows,
        evidences: evidences.rows.map(toEvidenceMetadata),
        authoritative_financials: {
          total_price: folioFinancial?.total_price ?? null,
          amount_paid: folioFinancial?.amount_paid ?? null,
          applied_deposit: folioFinancial?.applied_deposit ?? null,
          remaining_balance: authoritativeRemainingBalance,
          hotel_collectible_total: hotelCollectible.hotel_collectible_total,
          hotel_collectible_remaining_balance: hotelCollectible.hotel_collectible_remaining_balance,
          payment_responsibility: hotelCollectible.payment_responsibility,
          payment_status: folioFinancial?.payment_status ?? null,
        }
      }
    });
  } catch (err: any) {
    res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

// ─── PAYMENT EVIDENCE ENDPOINTS ───────────────────────────────────────────────

app.post(
  '/api/reservations/:id/payments/:paymentId/evidences',
  requireAuth,
  (req: any, res: any, next: any) => {
    memoryUpload.single('file')(req, res, (err: any) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({
            status: 'ERROR',
            code: 'FILE_TOO_LARGE',
            message: 'Ukuran file melebihi batas maksimum 10 MB'
          });
        }
        return res.status(400).json({
          status: 'ERROR',
          code: 'UPLOAD_ERROR',
          message: err.message || 'Error saat memproses file unggahan'
        });
      }
      next();
    });
  },
  async (req: any, res: any) => {
    const reservationId = Number(req.params.id);
    const paymentId = Number(req.params.paymentId);
    if (!Number.isInteger(reservationId) || reservationId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
    }
    if (!Number.isInteger(paymentId) || paymentId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid payment id' });
    }

    const propertyIdRaw = req.body?.property_id ?? req.query?.property_id;
    if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
    }
    const propertyId = Number(propertyIdRaw);
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
    }

    const file = req.file;
    if (!file) {
      return res.status(400).json({ status: 'ERROR', code: 'FILE_REQUIRED', message: 'File bukti pembayaran wajib diunggah' });
    }

    const evidenceType = (req.body?.evidence_type || 'BANK_TRANSFER') as PaymentEvidenceType;
    const note = req.body?.note || null;
    // Actor identity derived from authenticated token — never trust client
    const actorUserId = req.user?.id?.toString() || null;
    const actorName = req.user?.full_name || null;
    const actorRole = req.user?.role || null;
    const corrId = req.body?.correlation_id || req.headers['x-correlation-id'] || `corr_evid_${Date.now()}`;

    try {
      await assertPropertyScope(req, propertyId);
      const evidence = await uploadPaymentEvidence(pool, {
        propertyId,
        reservationId,
        paymentId,
        evidenceType,
        note,
        file: {
          mimetype: file.mimetype,
          size: file.size,
          originalname: file.originalname || 'evidence',
          buffer: file.buffer
        },
        correlationId: corrId,
        actorUserId,
        actorNameSnapshot: actorName,
        actorRoleSnapshot: actorRole
      });

      return res.status(201).json({
        status: 'SUCCESS',
        data: { evidence }
      });
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      return res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: err.message
      });
    }
  }
);

app.get('/api/reservations/:id/payments/:paymentId/evidences', requireAuth, async (req: any, res: any) => {
  const reservationId = Number(req.params.id);
  const paymentId = Number(req.params.paymentId);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
  }
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid payment id' });
  }

  const propertyIdRaw = req.query.property_id;
  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  const includeInactive = req.query.include_inactive !== 'false';

  try {
    await assertPropertyScope(req, propertyId);
    const evidences = await getPaymentEvidences(pool, propertyId, reservationId, paymentId, includeInactive);
    return res.json({
      status: 'OK',
      data: evidences
    });
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    return res.status(statusCode).json({
      status: 'ERROR',
      code: err.code || 'INTERNAL_ERROR',
      message: err.message
    });
  }
});

app.get('/api/reservations/:id/payments/:paymentId/evidences/:evidenceId', requireAuth, async (req: any, res: any) => {
  const reservationId = Number(req.params.id);
  const paymentId = Number(req.params.paymentId);
  const evidenceId = Number(req.params.evidenceId);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
  }
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid payment id' });
  }
  if (!Number.isInteger(evidenceId) || evidenceId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid evidence id' });
  }

  const propertyIdRaw = req.query.property_id;
  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  try {
    await assertPropertyScope(req, propertyId);
    const row = await getEvidenceRowById(pool, propertyId, reservationId, paymentId, evidenceId);
    return res.json({
      status: 'OK',
      data: toEvidenceMetadata(row)
    });
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    return res.status(statusCode).json({
      status: 'ERROR',
      code: err.code || 'INTERNAL_ERROR',
      message: err.message
    });
  }
});

app.get('/api/reservations/:id/payments/:paymentId/evidences/:evidenceId/content', requireAuth, async (req: any, res: any) => {
  const reservationId = Number(req.params.id);
  const paymentId = Number(req.params.paymentId);
  const evidenceId = Number(req.params.evidenceId);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
  }
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid payment id' });
  }
  if (!Number.isInteger(evidenceId) || evidenceId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid evidence id' });
  }

  const propertyIdRaw = req.query.property_id;
  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  const isDownload = req.query.download === '1' || req.query.download === 'true';
  // Actor identity derived from authenticated token — never trust client query params
  const actorUserId = req.user?.id?.toString() || null;
  const actorName = req.user?.full_name || null;
  const actorRole = req.user?.role || null;
  const corrId = req.query.correlation_id || req.headers['x-correlation-id'] || `corr_view_${Date.now()}`;

  try {
    await assertPropertyScope(req, propertyId);
    const row = await getEvidenceRowById(pool, propertyId, reservationId, paymentId, evidenceId);

    // Audit log
    await recordEvidenceAccessAudit(pool, {
      propertyId,
      reservationId,
      paymentId,
      evidenceId,
      action: isDownload ? 'PAYMENT_EVIDENCE_DOWNLOADED' : 'PAYMENT_EVIDENCE_VIEWED',
      actorUserId,
      actorNameSnapshot: actorName,
      actorRoleSnapshot: actorRole,
      correlationId: corrId
    });

    const disposition = isDownload
      ? `attachment; filename="${encodeURIComponent(row.original_filename)}"`
      : `inline; filename="${encodeURIComponent(row.original_filename)}"`;

    const fileBuffer = await getEvidenceFileBuffer(row.storage_key);

    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Content-Disposition', disposition);
    res.setHeader('Content-Length', fileBuffer.length);
    res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');

    return res.send(fileBuffer);
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    return res.status(statusCode).json({
      status: 'ERROR',
      code: err.code || 'INTERNAL_ERROR',
      message: err.message
    });
  }
});

app.post('/api/reservations/:id/payments/:paymentId/evidences/:evidenceId/deactivate', requireAuth, async (req: any, res: any) => {
  const reservationId = Number(req.params.id);
  const paymentId = Number(req.params.paymentId);
  const evidenceId = Number(req.params.evidenceId);
  if (!Number.isInteger(reservationId) || reservationId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
  }
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid payment id' });
  }
  if (!Number.isInteger(evidenceId) || evidenceId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid evidence id' });
  }

  const propertyIdRaw = req.body?.property_id ?? req.query?.property_id;
  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  const { reason, correlation_id } = req.body || {};
  if (!reason || !String(reason).trim()) {
    return res.status(400).json({ status: 'ERROR', code: 'DEACTIVATION_REASON_REQUIRED', message: 'Alasan penonaktifan bukti pembayaran wajib diisi' });
  }

  // Actor identity derived from authenticated token — never trust client
  const actorUserId = req.user?.id?.toString() || null;
  const actorName = req.user?.full_name || null;
  const actorRole = req.user?.role || null;
  const corrId = correlation_id || req.headers['x-correlation-id'] || `corr_deact_${Date.now()}`;

  try {
    await assertPropertyScope(req, propertyId);
    const updated = await deactivateEvidence(pool, {
      propertyId,
      reservationId,
      paymentId,
      evidenceId,
      reason: String(reason).trim(),
      correlationId: corrId,
      actorUserId,
      actorNameSnapshot: actorName,
      actorRoleSnapshot: actorRole
    });

    return res.status(200).json({
      status: 'SUCCESS',
      data: { evidence: updated }
    });
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    return res.status(statusCode).json({
      status: 'ERROR',
      code: err.code || 'INTERNAL_ERROR',
      message: err.message
    });
  }
});

// POST replace evidence: atomically save new file, create new row, deactivate old row, delete old file
app.post(
  '/api/reservations/:id/payments/:paymentId/evidences/:evidenceId/replace',
  requireAuth,
  (req: any, res: any, next: any) => {
    memoryUpload.single('file')(req, res, (err: any) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({
            status: 'ERROR',
            code: 'FILE_TOO_LARGE',
            message: 'Ukuran file melebihi batas maksimum 10 MB'
          });
        }
        return res.status(400).json({
          status: 'ERROR',
          code: 'UPLOAD_ERROR',
          message: err.message || 'Error saat memproses file unggahan'
        });
      }
      next();
    });
  },
  async (req: any, res: any) => {
    const reservationId = Number(req.params.id);
    const paymentId = Number(req.params.paymentId);
    const evidenceId = Number(req.params.evidenceId);
    if (!Number.isInteger(reservationId) || reservationId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid reservation id' });
    }
    if (!Number.isInteger(paymentId) || paymentId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid payment id' });
    }
    if (!Number.isInteger(evidenceId) || evidenceId <= 0) {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid evidence id' });
    }

    const propertyIdRaw = req.body?.property_id ?? req.query?.property_id;
    if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
      return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
    }
    const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }

  const file = req.file;
    if (!file) {
      return res.status(400).json({ status: 'ERROR', code: 'FILE_REQUIRED', message: 'File bukti pembayaran wajib diunggah' });
    }

    const evidenceType = (req.body?.evidence_type || 'BANK_TRANSFER') as PaymentEvidenceType;
    const note = req.body?.note || null;
    // Actor identity derived from authenticated token — never trust client
    const actorUserId = req.user?.id?.toString() || null;
    const actorName = req.user?.full_name || null;
    const actorRole = req.user?.role || null;
    const corrId = req.body?.correlation_id || req.headers['x-correlation-id'] || `corr_replace_${Date.now()}`;

    try {
      await assertPropertyScope(req, propertyId);
      const result = await replaceEvidence(pool, {
        propertyId,
        reservationId,
        paymentId,
        oldEvidenceId: evidenceId,
        evidenceType,
        note,
        file: {
          mimetype: file.mimetype,
          size: file.size,
          originalname: file.originalname || 'evidence',
          buffer: file.buffer
        },
        correlationId: corrId,
        actorUserId,
        actorNameSnapshot: actorName,
        actorRoleSnapshot: actorRole
      });

      return res.status(200).json({
        status: 'SUCCESS',
        data: {
          new_evidence: result.newEvidence,
          deactivated_evidence: result.deactivatedEvidence
        }
      });
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      return res.status(statusCode).json({
        status: 'ERROR',
        code: err.code || 'INTERNAL_ERROR',
        message: err.message
      });
    }
  }
);

// ==========================================
// OTA VOUCHER MANAGEMENT ENDPOINTS
// ==========================================

// GET /api/reservations/:id/ota-voucher — fetch active OTA voucher for the reservation's booking
app.get('/api/reservations/:id/ota-voucher', requireAuth, async (req: any, res: any) => {
  try {
    const reservationId = Number(req.params.id);
    if (!Number.isFinite(reservationId) || reservationId <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'ID reservasi tidak valid' });
    }
    const resRow = await pool.query(
      `SELECT r.id, r.booking_id, b.property_id, r.bukti_bayar_path
       FROM reservations r
       JOIN bookings b ON b.id = r.booking_id
       WHERE r.id = $1`,
      [reservationId]
    );
    if (!resRow.rows[0]) {
      return res.status(404).json({ status: 'ERROR', message: 'Reservasi tidak ditemukan' });
    }
    const bookingId = Number(resRow.rows[0].booking_id);
    const propertyId = Number(resRow.rows[0].property_id);
    const voucherRes = await pool.query(
      `SELECT id, booking_id, evidence_type, original_filename, mime_type, file_size_bytes, note, uploaded_at, created_at
       FROM booking_evidences
       WHERE booking_id = $1 AND evidence_type = 'OTA_VOUCHER' AND is_active = TRUE
       ORDER BY id DESC LIMIT 1`,
      [bookingId]
    );
    let voucher = voucherRes.rows[0] || null;

    if (!voucher) {
      // Fallback 1: check active payment_evidences for this reservation or sibling reservations in same booking
      const peRes = await pool.query(
        `SELECT pe.id, $1::int AS booking_id, 'OTA_VOUCHER' AS evidence_type,
                pe.original_filename, pe.mime_type, pe.file_size_bytes, pe.note, pe.uploaded_at, pe.created_at
         FROM payment_evidences pe
         WHERE pe.property_id = $2
           AND pe.is_active = TRUE
           AND (
             pe.reservation_id = $3
             OR pe.reservation_id IN (SELECT id FROM reservations WHERE booking_id = $1)
           )
         ORDER BY CASE WHEN pe.reservation_id = $3 THEN 0 ELSE 1 END, pe.id DESC
         LIMIT 1`,
        [bookingId, propertyId, reservationId]
      );
      if (peRes.rows[0]) {
        voucher = peRes.rows[0];
      }
    }

    if (!voucher) {
      // Fallback 2: check reservations.bukti_bayar_path on this reservation or siblings
      const pathRes = await pool.query(
        `SELECT id, bukti_bayar_path, updated_at, created_at
         FROM reservations
         WHERE booking_id = $1
           AND NULLIF(BTRIM(bukti_bayar_path), '') IS NOT NULL
         ORDER BY CASE WHEN id = $2 THEN 0 ELSE 1 END, id ASC
         LIMIT 1`,
        [bookingId, reservationId]
      );
      if (pathRes.rows[0]) {
        const rawPath = String(pathRes.rows[0].bukti_bayar_path).trim();
        const ext = path.extname(rawPath).toLowerCase();
        const mime = ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : 'image/jpeg';
        voucher = {
          id: Number(pathRes.rows[0].id),
          booking_id: bookingId,
          evidence_type: 'OTA_VOUCHER',
          original_filename: path.basename(rawPath) || 'Voucher OTA',
          mime_type: mime,
          file_size_bytes: null,
          note: 'Bukti / Voucher Reservasi',
          uploaded_at: pathRes.rows[0].updated_at || pathRes.rows[0].created_at,
          created_at: pathRes.rows[0].created_at
        };
      }
    }

    return res.json({
      status: 'SUCCESS',
      data: {
        voucher
      }
    });
  } catch (err: any) {
    return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal mengambil voucher OTA' });
  }
});

// POST /api/reservations/:id/ota-voucher — upload or replace active OTA voucher
app.post(
  '/api/reservations/:id/ota-voucher',
  requireAuth,
  (req: any, res: any, next: any) => {
    memoryUpload.single('file')(req, res, (err: any) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({
            status: 'ERROR',
            code: 'FILE_TOO_LARGE',
            message: 'Ukuran file melebihi batas maksimum 10 MB'
          });
        }
        return res.status(400).json({
          status: 'ERROR',
          code: 'UPLOAD_ERROR',
          message: err.message || 'Error saat memproses file voucher'
        });
      }
      next();
    });
  },
  async (req: any, res: any) => {
    try {
      const reservationId = Number(req.params.id);
      if (!Number.isFinite(reservationId) || reservationId <= 0) {
        return res.status(400).json({ status: 'ERROR', message: 'ID reservasi tidak valid' });
      }
      const file = req.file;
      if (!file) {
        return res.status(400).json({ status: 'ERROR', code: 'FILE_REQUIRED', message: 'File voucher OTA wajib diunggah' });
      }
      const resRow = await pool.query(
        `SELECT r.id, r.room_id, r.booking_id, b.property_id
         FROM reservations r
         JOIN bookings b ON b.id = r.booking_id
         WHERE r.id = $1`,
        [reservationId]
      );
      if (!resRow.rows[0]) {
        return res.status(404).json({ status: 'ERROR', message: 'Reservasi tidak ditemukan' });
      }
      const row = resRow.rows[0];
      const bookingId = Number(row.booking_id);
      const propertyId = Number(row.property_id);
      const actor = resolveAuditActorName(req, req.body?.actor) || 'USER';

      const savedVoucher = await saveBookingEvidenceFile(propertyId, {
        mimetype: file.mimetype,
        size: file.size,
        originalname: file.originalname || 'ota_voucher',
        buffer: file.buffer
      });

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Deactivate any existing active OTA_VOUCHER for this booking
        await client.query(
          `UPDATE booking_evidences
           SET is_active = FALSE, updated_at = NOW()
           WHERE booking_id = $1 AND evidence_type = 'OTA_VOUCHER' AND is_active = TRUE`,
          [bookingId]
        );
        // Insert new voucher
        const insertRes = await client.query(
          `INSERT INTO booking_evidences (
             property_id, booking_id, evidence_type, storage_key,
             original_filename, mime_type, file_size_bytes, note,
             is_active, uploaded_by_user_id, uploaded_by_name_snapshot,
             uploaded_by_role_snapshot, uploaded_at, created_at, updated_at
           ) VALUES ($1, $2, 'OTA_VOUCHER', $3, $4, $5, $6, $7, TRUE, $8, $9, $10, NOW(), NOW(), NOW())
           RETURNING id, booking_id, evidence_type, original_filename, mime_type, file_size_bytes, uploaded_at`,
          [
            propertyId,
            bookingId,
            savedVoucher.storageKey,
            file.originalname || 'ota_voucher',
            file.mimetype,
            savedVoucher.fileSizeBytes,
            req.body?.note || 'Voucher OTA diunggah oleh staf',
            req?.user?.id != null ? String(req.user.id) : null,
            actor,
            req?.user?.role != null ? String(req.user.role) : null
          ]
        );
        await client.query('COMMIT');

        broadcastEvent('ReservationUpdated', {
          reservation_id: reservationId,
          booking_id: bookingId,
          action: 'OTA_VOUCHER_UPLOADED',
          timestamp: new Date().toISOString()
        }, propertyId);

        return res.json({
          status: 'SUCCESS',
          message: 'Voucher OTA berhasil diunggah',
          data: {
            voucher: insertRes.rows[0]
          }
        });
      } catch (dbErr) {
        await client.query('ROLLBACK');
        throw dbErr;
      } finally {
        client.release();
      }
    } catch (err: any) {
      return res.status(500).json({ status: 'ERROR', message: err?.message || 'Gagal mengunggah voucher OTA' });
    }
  }
);

// GET /api/reservations/:id/ota-voucher/content — stream file content of active OTA voucher
app.get('/api/reservations/:id/ota-voucher/content', requireAuth, async (req: any, res: any) => {
  try {
    const reservationId = Number(req.params.id);
    if (!Number.isFinite(reservationId) || reservationId <= 0) {
      return res.status(400).send('ID reservasi tidak valid');
    }
    const resRow = await pool.query(
      `SELECT r.booking_id, b.property_id
       FROM reservations r
       JOIN bookings b ON b.id = r.booking_id
       WHERE r.id = $1`,
      [reservationId]
    );
    if (!resRow.rows[0]) return res.status(404).send('Reservation not found');
    const bookingId = Number(resRow.rows[0].booking_id);
    const propertyId = Number(resRow.rows[0].property_id);

    const vRow = await pool.query(
      `SELECT storage_key, mime_type, original_filename
       FROM booking_evidences
       WHERE booking_id = $1 AND evidence_type = 'OTA_VOUCHER' AND is_active = TRUE
       ORDER BY id DESC LIMIT 1`,
      [bookingId]
    );
    if (vRow.rows[0]) {
      const buffer = await getEvidenceFileBuffer(vRow.rows[0].storage_key);
      res.setHeader('Content-Type', vRow.rows[0].mime_type || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(vRow.rows[0].original_filename || 'voucher')}"`);
      return res.send(buffer);
    }

    // Fallback 1: payment_evidences for reservation or booking siblings
    const peRow = await pool.query(
      `SELECT storage_key, mime_type, original_filename
       FROM payment_evidences
       WHERE property_id = $1
         AND is_active = TRUE
         AND (
           reservation_id = $2
           OR reservation_id IN (SELECT id FROM reservations WHERE booking_id = $3)
         )
       ORDER BY CASE WHEN reservation_id = $2 THEN 0 ELSE 1 END, id DESC
       LIMIT 1`,
      [propertyId, reservationId, bookingId]
    );
    if (peRow.rows[0]) {
      const buffer = await getEvidenceFileBuffer(peRow.rows[0].storage_key);
      res.setHeader('Content-Type', peRow.rows[0].mime_type || 'image/jpeg');
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(peRow.rows[0].original_filename || 'voucher')}"`);
      return res.send(buffer);
    }

    // Fallback 2: reservations.bukti_bayar_path
    const pathRow = await pool.query(
      `SELECT bukti_bayar_path
       FROM reservations
       WHERE booking_id = $1
         AND NULLIF(BTRIM(bukti_bayar_path), '') IS NOT NULL
       ORDER BY CASE WHEN id = $2 THEN 0 ELSE 1 END, id ASC
       LIMIT 1`,
      [bookingId, reservationId]
    );
    if (pathRow.rows[0]?.bukti_bayar_path) {
      const rawBuktiPath = String(pathRow.rows[0].bukti_bayar_path).trim();
      if (!rawBuktiPath.includes('..')) {
        const cleanKey = rawBuktiPath.replace(/^\/+/, '');
        const ext = path.extname(cleanKey).toLowerCase();
        const mime = ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        try {
          const buffer = await getEvidenceFileBuffer(cleanKey);
          res.setHeader('Content-Type', mime);
          res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(path.basename(cleanKey) || 'voucher')}"`);
          return res.send(buffer);
        } catch {
          const uploadsCandidate = path.resolve(__dirname, '..', cleanKey);
          if (fs.existsSync(uploadsCandidate)) {
            res.setHeader('Content-Type', mime);
            return res.sendFile(uploadsCandidate);
          }
        }
      }
    }

    return res.status(404).send('Voucher not found');
  } catch (err: any) {
    return res.status(500).send(err?.message || 'Error reading voucher');
  }
});

// POST canonical temporary availability hold.
app.post('/api/availability/lock', async (req, res) => {
  const { reservation_id, room_type, room_type_id, start, end, qty, ttl_minutes, legacy_compatible } = req.body;
  if (!start || !end || !qty) return res.status(400).json({ status: 'ERROR', message: 'missing parameters' });
  if (reservation_id !== null && reservation_id !== undefined && String(reservation_id).trim() !== '') {
    return res.status(400).json({ status: 'ERROR', message: 'reservation_id is not allowed for temporary hold endpoint' });
  }
  const holdQty = Number(qty);
  if (!Number.isInteger(holdQty) || holdQty <= 0) {
    return res.status(400).json({ status: 'ERROR', message: 'qty must be a positive integer' });
  }
  const normalizedStart = normalizeHotelDate(start);
  const normalizedEnd = normalizeHotelDate(end);
  if (!normalizedStart || !normalizedEnd || normalizedStart >= normalizedEnd) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid hotel date range' });
  }

  let canonicalId: number;
  let canonicalName: string;
  if (room_type_id !== null && room_type_id !== undefined && String(room_type_id).trim() !== '') {
    canonicalId = Number(room_type_id);
    if (!Number.isInteger(canonicalId) || canonicalId <= 0) {
      return res.status(400).json({ status: 'ERROR', message: 'invalid room_type_id' });
    }
    const typeRow = await pool.query('SELECT name FROM room_types WHERE id = $1', [canonicalId]);
    if (!hasRows(typeRow)) {
      return res.status(409).json({ status: 'ERROR', message: `room_type_id ${canonicalId} not found` });
    }
    canonicalName = String(typeRow.rows[0].name);
  } else {
    if (legacy_compatible !== true) {
      return res.status(400).json({
        status: 'ERROR',
        code: 'CANONICAL_ROOM_TYPE_REQUIRED',
        message: 'room_type_id is required for temporary availability holds'
      });
    }
    canonicalName = String(room_type || '').trim();
    if (!canonicalName) {
      return res.status(400).json({ status: 'ERROR', message: 'room_type is required in legacy-compatible mode' });
    }
    const typeRows = await pool.query('SELECT id, name FROM room_types WHERE name = $1 ORDER BY id', [canonicalName]);
    if (typeRows.rowCount !== 1) {
      const code = typeRows.rowCount === 0 ? 'ROOM_TYPE_NAME_NOT_FOUND' : 'ROOM_TYPE_NAME_AMBIGUOUS';
      return res.status(409).json({
        status: 'ERROR',
        code,
        message: typeRows.rowCount === 0
          ? `room_type ${canonicalName} not found`
          : `room_type ${canonicalName} is ambiguous`
      });
    }
    canonicalId = Number(typeRows.rows[0].id);
    canonicalName = String(typeRows.rows[0].name);
  }

  const dates = enumerateHotelDates(normalizedStart, normalizedEnd);
  const client = await pool.connect();
  const now = new Date();
  const ttl = ttl_minutes === undefined || ttl_minutes === null || ttl_minutes === '' ? 30 : Number(ttl_minutes);
  if (!Number.isFinite(ttl) || ttl <= 0) {
    client.release();
    return res.status(400).json({ status: 'ERROR', message: 'ttl_minutes must be greater than zero' });
  }
  const expiresAt = new Date(now.getTime() + ttl * 60 * 1000);

  try {
    await client.query('BEGIN');
    const availabilityRows = await lockCanonicalAvailabilityRows(
      client,
      dates.map(date => ({ roomTypeId: canonicalId, roomTypeName: canonicalName, date }))
    );
    for (const date of dates) {
      const row = availabilityRows.get(canonicalAvailabilityKey(canonicalId, date))!;
      const available = row.totalRooms - row.reservedQty;
      if (available < holdQty) {
        throw new Error(`INVENTORY_INTEGRITY_ERROR: capacity exhausted for ${canonicalName} on ${date} (available=${available}, requested=${holdQty})`);
      }
    }
    for (const date of dates) {
      await mutateCanonicalAvailabilityRow(
        client,
        availabilityRows.get(canonicalAvailabilityKey(canonicalId, date))!,
        holdQty
      );
      await client.query(
        'INSERT INTO availability_locks (reservation_id, room_type_id, room_type, date, qty_locked, lock_expires_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [null, canonicalId, canonicalName, date, holdQty, expiresAt.toISOString()]
      );
    }

    await client.query('COMMIT');
    res.json({ status: 'OK', message: 'locked', expires_at: expiresAt.toISOString(), room_type_id: canonicalId });
  } catch (err: any) {
    await client.query('ROLLBACK');
    const message = String(err?.message || err);
    res.status(message.includes('INVENTORY_INTEGRITY_ERROR') ? 409 : 500).json({ status: 'ERROR', message });
  } finally {
    client.release();
  }
});

// Authentication & User Identity routes (must be mounted before broad /api domain routers)
app.use('/api/auth', createAuthRouter(pool));
app.use('/api/users', createUsersRouter(pool));

// Property management routes (CRUD + list)
app.use('/api/properties', createPropertiesRouter(pool));

// Property branding, features & front office settings routes
app.use('/api/properties', createPropertyBrandingRouter(pool));
app.use('/api/properties', createFeatureRouter(pool));
app.use('/api/properties', createFrontOfficeSettingsRouter(pool));
app.use('/api/front-office', createFrontOfficeSettingsRouter(pool));
app.use('/api/settings/property/payment-instructions', createPropertyPaymentInstructionsRouter(pool));
app.use('/api/pos/payment-config', createPosPaymentConfigRouter(pool));
app.use('/api/pos/communication-settings', createPosCommunicationSettingsRouter(pool));
app.use('/api/pos/pricing-settings', createPosPricingSettingsRouter(pool));
app.use('/api/properties', createPropertyPaymentInstructionsRouter(pool));
app.use('/api/settings/property/registration-form/terms', createPropertyRegistrationFormTermsRouter(pool));
app.use('/api/properties', createPropertyRegistrationFormTermsRouter(pool));

// RM-1C Room Master domain routes (mounted after all legacy /api/rooms registrations)
app.use('/api/room-categories', createRoomCategoriesRouter(pool));
app.use('/api/room-types', createRoomTypesRouter(pool));
app.use('/api/rooms', createRoomsRouter(pool));
app.use('/api/reports', createReportsRouter(pool));
app.use('/api/room-operational-blocks', createRoomOperationalBlocksRouter(pool));
// Guest Communication routes MUST be mounted before /api/guests to avoid /:id collision
app.use('/api/guests', createGuestCommunicationRouter(pool));
app.use('/api/guests', createGuestsRouter(pool));
app.use('/api/reservations', createReservationGuestsRouter(pool));
app.use('/api/reservations', createReservationSpecialRequestsRouter(pool));
app.use('/api', createRoomMoveRouter(pool, broadcastEvent));
app.use('/api', createComplimentaryRouter(pool, broadcastEvent));
app.use('/api/housekeeping', createHousekeepingRouter(pool, broadcastEvent));
app.use('/api/attendance', createAttendanceRouter(pool));
app.use('/api/hrd', createHrdRouter(pool));
app.use('/api/employee-mobile', createEmployeeMobileRouter(pool));
app.use('/api/schedule', createScheduleRouter(pool));
app.use('/api/pricing', createPricingRouter(pool));
app.use('/api/stay-charges', createStayChargesRouter(pool));
app.use('/api/transactions', createTransactionsRouter(pool));
app.use('/api/suppliers', createSuppliersRouter(pool));
app.use('/api/ota-sources', createOtaRouter(pool));
app.use('/api/identity', createIdentityExtractionRouter(pool, uploadDir));
app.use('/api/ocr', createIdentityExtractionRouter(pool, uploadDir));
app.use('/api/documents', createDocumentRouter(pool));
app.use('/api/regions', createRegionMasterRouter(pool));
app.use('/api', createDepositRouter(pool));
app.use('/api', createIdentityCustodyRouter(pool));
app.use('/api/settings/purchases', createPurchaseSettingsRouter(pool));
app.use('/api/settings/role-permissions', createRolePermissionsRouter(pool));
app.use('/api/hrd/role-permissions', createRolePermissionsRouter(pool));
app.use('/api/access-control', createAccessControlRouter(pool));
app.use('/api/help-docs', createHelpRouter());
app.use('/api/activity-logs', createActivityLogRouter(pool));
app.use('/api/pos/hpp-calculator', createHppCalculatorRouter(pool));



// GET tapechart: rooms × dates with reservations per cell
app.get('/api/tapechart', async (req, res) => {
  const propertyIdRaw = req.query.property_id;
  if (propertyIdRaw === undefined || propertyIdRaw === null || String(propertyIdRaw).trim() === '') {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'property_id is required' });
  }
  const propertyId = Number(propertyIdRaw);
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ status: 'ERROR', code: 'VALIDATION_ERROR', message: 'invalid property_id' });
  }
  const propCheck = await pool.query('SELECT id FROM properties WHERE id = $1', [propertyId]);
  if ((propCheck.rowCount ?? 0) === 0) {
    return res.status(404).json({ status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: `property ${propertyId} not found` });
  }

  const defaultStart = hotelDateFromInstant(new Date());
  const start = normalizeHotelDate(req.query.start || defaultStart);
  const end = normalizeHotelDate(req.query.end || addHotelDays(defaultStart, 7));
  if (!start || !end || start >= end) {
    return res.status(400).json({ status: 'ERROR', message: 'invalid hotel date range' });
  }
  // RM-2B.1: inactive Room Master entities are hidden from the operational
  // grid by default; explicit opt-in keeps them reachable for future filters.
  const includeInactive = ['1', 'true', 'yes'].includes(String(req.query.include_inactive || '').toLowerCase());

  try {
    // fetch rooms (RM-2B.1: canonical Room Master fields + future commitment aggregate)
    const includeClause = includeInactive ? '' : 'AND COALESCE(r.is_active, TRUE) AND COALESCE(rt.is_active, TRUE)';
    const roomsRes = await pool.query(`
      SELECT r.id, r.room_number,
             r.room_type_id, rt.code AS room_type_code,
             COALESCE(rt.name, r.name, 'Standard Room') AS name,
             rt.name AS canonical_room_type,
             rt.display_order AS room_type_display_order,
             rc.id AS room_category_id,
             rc.code AS room_category_code,
             rc.name AS room_category_name,
             rc.display_order AS room_category_display_order,
             rc.is_active AS room_category_is_active,
             COALESCE(r.is_active, TRUE) AS room_is_active,
             COALESCE(rt.is_active, TRUE) AS room_type_is_active,
             r.floor,
             r.status,
             r.status AS operational_status,
             f.future_count,
             f.next_check_in
      FROM rooms r
      LEFT JOIN room_types rt ON rt.id = r.room_type_id
      LEFT JOIN room_categories rc
        ON rc.id = rt.room_category_id AND rc.property_id = rt.property_id
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS future_count, MIN(r2.check_in) AS next_check_in
        FROM reservations r2
        WHERE r2.room_id = r.id
          AND r2.status = 'BOOKED'
          AND r2.check_in > (now() AT TIME ZONE 'Asia/Jakarta')::date
      ) f ON TRUE
      WHERE r.property_id = $1 ${includeClause}
      ORDER BY r.room_number
    `, [propertyId]);
    const rooms = roomsRes.rows;

    // fetch reservations overlapping range (only for property-owned rooms)
    const roomIds = rooms.map((r: any) => Number(r.id));
    const reservationsRes = roomIds.length > 0
      ? await pool.query(
          `SELECT r.*, r.id as reservation_id, r.booking_number as legacy_booking_number,
                  b.bid, b.id as booking_id_value,
                  b.booking_source,
                  COALESCE(b.booking_channel, r.booking_channel) AS booking_channel,
                  b.payment_responsibility,
                  ota.name AS ota_source_name
           FROM reservations r
           LEFT JOIN bookings b ON b.id = r.booking_id
           LEFT JOIN ota_sources ota ON ota.id = r.ota_source_id
           WHERE r.room_id = ANY($1::int[])
             AND NOT (check_out < $2::timestamp OR check_in >= $3::timestamp)`,
          [roomIds, start, end]
        )
      : { rows: [] as any[] };
    const reservations = reservationsRes.rows;

    // fetch room operational blocks overlapping range (CALENDAR-UX-1)
    const blocksRes = roomIds.length > 0
      ? await pool.query(
          `SELECT b.id, b.property_id, b.room_id, b.room_type_id,
                  b.block_type, to_char(b.start_date, 'YYYY-MM-DD') AS start_date,
                  to_char(b.end_date, 'YYYY-MM-DD') AS end_date,
                  b.reason, b.maintenance_task_id, b.status,
                  b.created_by, b.created_at, b.released_by, b.released_at
           FROM room_operational_blocks b
           WHERE b.room_id = ANY($1::int[])
             AND b.status = 'ACTIVE'
             AND NOT (b.end_date <= $2::date OR b.start_date >= $3::date)
           ORDER BY b.start_date ASC, b.id ASC`,
          [roomIds, start, end]
        )
      : { rows: [] as any[] };
    const operationalBlocks = blocksRes.rows;

    const operationalBlocksByRoom: Record<string, any[]> = {};
    for (const b of operationalBlocks) {
      const rid = String(b.room_id);
      if (!operationalBlocksByRoom[rid]) operationalBlocksByRoom[rid] = [];
      operationalBlocksByRoom[rid].push(b);
    }

    // fetch active blocking findings for rooms (CALENDAR-UX-1)
    const blockingFindingsRes = roomIds.length > 0
      ? await pool.query(
          `SELECT f.id, f.room_id, f.finding_type_code, f.finding_type_label,
                  f.severity, f.notes, f.created_at,
                  COALESCE(f.block_room_ready, ft.block_room_ready, FALSE) AS block_room_ready
           FROM housekeeping_task_findings f
           LEFT JOIN housekeeping_finding_types ft ON ft.id = f.finding_type_id
           WHERE f.room_id = ANY($1::int[])
             AND UPPER(f.status) IN ('OPEN', 'ACTIVE')
             AND COALESCE(f.block_room_ready, ft.block_room_ready, FALSE) = TRUE
           ORDER BY f.id DESC`,
          [roomIds]
        )
      : { rows: [] as any[] };
    const blockingFindings = blockingFindingsRes.rows;

    const blockingFindingsByRoom: Record<string, any[]> = {};
    for (const f of blockingFindings) {
      const rid = String(f.room_id);
      if (!blockingFindingsByRoom[rid]) blockingFindingsByRoom[rid] = [];
      blockingFindingsByRoom[rid].push(f);
    }

    // fetch checkout inspections for turnover context
    const resIds = reservations.map((r: any) => Number(r.id)).filter(Boolean);
    const checkoutInspectionsRes = resIds.length > 0
      ? await pool.query(
          `SELECT id, reservation_id, status, inspection_result, issue_type, issue_note, estimated_charge
           FROM housekeeping_tasks
           WHERE property_id = $1 AND task_type = 'CHECKOUT_ROOM_CHECK' AND reservation_id = ANY($2::int[])
           ORDER BY id DESC`,
          [propertyId, resIds]
        )
      : { rows: [] as any[] };

    const checkoutInspectionByRes = new Map<number, any>();
    for (const row of checkoutInspectionsRes.rows) {
      const rid = Number(row.reservation_id);
      if (!checkoutInspectionByRes.has(rid)) {
        let clearanceState = 'REQUESTED';
        if (row.status === 'IN_PROGRESS') clearanceState = 'INSPECTING';
        else if (row.status === 'DONE' || row.status === 'VERIFIED') {
          clearanceState = row.inspection_result === 'ISSUE_FOUND' ? 'ISSUE_FOUND' : 'CLEAR';
        }
        checkoutInspectionByRes.set(rid, {
          task_id: row.id,
          status: row.status,
          clearance_state: clearanceState,
          inspection_result: row.inspection_result,
          issue_type: row.issue_type,
          issue_note: row.issue_note,
          estimated_charge: row.estimated_charge !== null ? Number(row.estimated_charge) : null
        });
      }
    }

    // fetch availability for range (per room type & date) - scoped to property's room types
    const propertyTypeRes = await pool.query('SELECT id FROM room_types WHERE property_id = $1', [propertyId]);
    const propertyTypeIds = propertyTypeRes.rows.map((r: any) => Number(r.id));
    const availabilityRes = propertyTypeIds.length > 0
      ? await pool.query(
          `SELECT ad.room_type_id, ad.room_type, ad.date, ad.total_rooms, ad.reserved_qty, (ad.total_rooms - ad.reserved_qty) as sellable
           FROM availability_dates ad
           WHERE ad.room_type_id = ANY($1::int[])
             AND (ad.date AT TIME ZONE 'Asia/Jakarta')::date >= $2::date
             AND (ad.date AT TIME ZONE 'Asia/Jakarta')::date < $3::date`,
          [propertyTypeIds, start, end]
        )
      : { rows: [] as any[] };
    const availability = availabilityRes.rows;

    const dates = enumerateHotelDates(start, end);

    // Build map for quick lookup
    const reservationsByRoom: Record<string, any[]> = {};
    for (const r of reservations) {
      const rid = String(r.room_id);
      if (!reservationsByRoom[rid]) reservationsByRoom[rid] = [];
      reservationsByRoom[rid].push(r);
    }

    const availabilityMap: Record<string, any> = {};
    for (const a of availability) {
      const dateKey = hotelDateKey(a.date);
      // RM-1B: canonical id key preferred; legacy name key kept as fallback identity
      const idKey = a.room_type_id == null ? null : `id:${a.room_type_id}|${dateKey}`;
      const nameKey = `name:${a.room_type}|${dateKey}`;
      const normalizedAvailability = { ...a, date: dateKey };
      if (idKey) availabilityMap[idKey] = normalizedAvailability;
      if (!(nameKey in availabilityMap)) {
        availabilityMap[nameKey] = normalizedAvailability;
      }
    }

    const resultRooms = rooms.map((room: any) => {
      const cells = dates.map((d) => {
        const dateStr = d;
        const allRoomRes = reservationsByRoom[String(room.id)] || [];
        // reservations for this room that cover this date (night stay)
        // Overnight: [check_in, check_out). DAY_USE occupies only the check_in hotel date.
        const resForRoom = allRoomRes
          .filter((r: any) => reservationOccupiesTapechartDate(r, dateStr))
          .map((r: any) => toTapechartCellReservation(r));

        // TURNOVER-1: departures and arrivals on this cell date
        const departures = allRoomRes.filter((r: any) => hotelDateKey(r.check_out) === dateStr);
        const arrivals = allRoomRes.filter((r: any) => hotelDateKey(r.check_in) === dateStr);

        let turnover: any = null;
        if (departures.length > 0 || arrivals.length > 0) {
          const outgoingRes = departures[0] || null;
          const incomingRes = arrivals[0] || null;

          const outgoingChk = outgoingRes ? checkoutInspectionByRes.get(Number(outgoingRes.id)) || null : null;
          const outgoing = outgoingRes ? {
            id: outgoingRes.id,
            guest_name: outgoingRes.guest_name,
            check_out: hotelDateKey(outgoingRes.check_out),
            checked_out_at: outgoingRes.checked_out_at ? new Date(outgoingRes.checked_out_at).toISOString() : null,
            status: outgoingRes.status,
            checkout_inspection: outgoingChk
          } : null;

          let incoming: any = null;
          if (incomingRes) {
            const incomingStatus = String(incomingRes.status || '').toUpperCase();
            const isOutgoingInHouse = departures.some(
              (dep: any) => Number(dep.id) !== Number(incomingRes.id) && String(dep.status).toUpperCase() === 'CHECKED_IN'
            );
            const roomPhysical = normalizePhysicalRoomStatus(room.status);
            let isReady = false;
            let reasonCode: string | null = null;
            let reasonMessage: string | null = null;
            let state: TurnoverState = 'NONE';

            if (incomingStatus === 'CHECKED_IN' || incomingStatus === 'CHECKED_OUT') {
              state = 'READY';
              isReady = true;
            } else if (isOutgoingInHouse) {
              state = 'OUTGOING_OCCUPIED';
              reasonCode = 'OUTGOING_NOT_CHECKED_OUT';
              reasonMessage = 'Tamu sebelumnya belum check-out.';
            } else if (roomPhysical === 'VACANT_DIRTY' || roomPhysical === 'CLEANING') {
              state = 'CLEANING';
              reasonCode = 'HOUSEKEEPING_IN_PROGRESS';
              reasonMessage = 'Kamar sedang dipersiapkan Housekeeping.';
            } else if (roomPhysical === 'OUT_OF_ORDER' || roomPhysical === 'OUT_OF_SERVICE') {
              state = 'OUT_OF_SERVICE';
              reasonCode = 'ROOM_OUT_OF_SERVICE';
              reasonMessage = 'Kamar sedang dalam pemeliharaan (Out of Order / Out of Service).';
            } else if (isReadyPhysicalStatus(roomPhysical)) {
              state = 'READY';
              isReady = true;
            } else {
              state = 'NONE';
              reasonCode = 'ROOM_NOT_READY';
              reasonMessage = 'Kamar belum siap untuk check-in.';
            }

            incoming = {
              reservation_id: incomingRes.id,
              guest_name: incomingRes.guest_name,
              check_in: hotelDateKey(incomingRes.check_in),
              status: incomingRes.status,
              is_ready: isReady,
              reason_code: reasonCode,
              reason_message: reasonMessage
            };
          }

          let turnoverState: TurnoverState = 'NONE';
          if (incoming) {
            turnoverState = incoming.is_ready ? 'READY' : (outgoing?.status === 'CHECKED_IN' ? 'OUTGOING_OCCUPIED' : 'CLEANING');
          } else if (outgoing) {
            turnoverState = outgoing.status === 'CHECKED_IN' ? 'OUTGOING_OCCUPIED' : 'READY';
          }

          turnover = {
            has_turnover: departures.length > 0 && arrivals.length > 0,
            turnover_state: turnoverState,
            outgoing,
            incoming
          };
        }

        const allRoomBlocks = operationalBlocksByRoom[String(room.id)] || [];
        const blocksForCell = allRoomBlocks.filter((b: any) => {
          return dateStr >= b.start_date && dateStr < b.end_date;
        });

        // Canonical rooms never fall through to a duplicate display name.
        // Name lookup is compatibility-only for rooms without room_type_id.
        const availIdKey = room.room_type_id == null ? null : `id:${room.room_type_id}|${dateStr}`;
        const availNameKey = `name:${room.name}|${dateStr}`;
        const avail = availIdKey
          ? availabilityMap[availIdKey] || null
          : availabilityMap[availNameKey] || null;
        return {
          date: dateStr,
          reservations: resForRoom,
          operational_blocks: blocksForCell,
          departures: departures.map((r: any) => ({
            id: r.id,
            guest_name: r.guest_name,
            check_out: hotelDateKey(r.check_out),
            status: r.status
          })),
          arrivals: arrivals.map((r: any) => ({
            id: r.id,
            guest_name: r.guest_name,
            check_in: hotelDateKey(r.check_in),
            status: r.status
          })),
          effective_arrivals: listEffectiveArrivalsForDate(allRoomRes, dateStr),
          effective_departures: listEffectiveDeparturesForDate(allRoomRes, dateStr),
          turnover,
          availability: avail
        };
      });

      const roomBlocks = operationalBlocksByRoom[String(room.id)] || [];
      const roomBlockingFindings = blockingFindingsByRoom[String(room.id)] || [];

      return {
        id: room.id,
        room_id: room.id,
        room_number: room.room_number,
        name: room.name,
        room_type_id: room.room_type_id,
        room_type_code: room.room_type_code ?? null,
        room_type_name: room.canonical_room_type || room.name,
        room_type_display_order: Number(room.room_type_display_order ?? 0),
        room_category_id: room.room_category_id == null ? null : Number(room.room_category_id),
        room_category_code: room.room_category_code ?? null,
        room_category_name: room.room_category_name ?? null,
        room_category_display_order: Number(room.room_category_display_order ?? 0),
        room_category_is_active: room.room_category_is_active ?? null,
        room_is_active: room.room_is_active,
        room_type_is_active: room.room_type_is_active,
        floor: room.floor ?? null,
        status: room.status,
        operational_status: room.operational_status ?? room.status,
        future_reservation_count: Number(room.future_count || 0),
        next_future_check_in: room.next_check_in ? hotelDateKey(room.next_check_in) : null,
        operational_blocks: roomBlocks,
        blocking_findings: roomBlockingFindings,
        has_blocking_finding: roomBlockingFindings.length > 0,
        cells
      };
    });

    return res.json({ status: 'OK', start, end, rooms: resultRooms });
  } catch (err: any) {
    console.error('Error /api/tapechart', err);
    return res.status(500).json({ status: 'ERROR', message: err.message });
  }
});

app.use('/api/doku', createDokuRouter({ pool, assertPropertyScope, broadcastEvent }));
app.use('/api/public', createPublicRoomOrderAndWebhookRouter({ pool, assertPropertyScope, broadcastEvent }));
app.use('/api/webhooks', createPublicRoomOrderAndWebhookRouter({ pool, assertPropertyScope, broadcastEvent }));

// SPA fallback for non-API client routes
if (fs.existsSync(frontendDist)) {
  app.get('*', (req: any, res: any, next: any) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return next();
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

// Release expired canonical temporary holds. NULL-ID holds remain classified
// and untouched for explicit historical handling.
export async function sweepExpiredLocks(now: Date = new Date()) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const expired = await client.query(
      `SELECT *
       FROM availability_locks
       WHERE lock_expires_at <= $1
       ORDER BY room_type_id ASC NULLS LAST, date ASC, id ASC
       FOR UPDATE`,
      [now.toISOString()]
    );
    const canonicalReleases = new Map<string, { roomTypeId: number; roomTypeName: string; date: string; quantity: number; lockIds: number[] }>();
    const reservationLocks: any[] = [];
    let legacyLocksSkipped = 0;

    for (const row of expired.rows) {
      const lockId = Number(row.id);
      const lockQty = Number(row.qty_locked || 0);
      if (!Number.isInteger(lockQty) || lockQty <= 0) {
        throw new Error(`INVENTORY_INTEGRITY_ERROR: invalid qty_locked on lock ${lockId} (qty_locked=${row.qty_locked})`);
      }

      if (row.reservation_id === null || row.reservation_id === undefined) {
        if (row.room_type_id === null || row.room_type_id === undefined) {
          legacyLocksSkipped += 1;
          continue;
        }
        const roomTypeId = Number(row.room_type_id);
        if (!Number.isInteger(roomTypeId) || roomTypeId <= 0) {
          throw new Error(`INVENTORY_INTEGRITY_ERROR: invalid room_type_id on lock ${lockId}`);
        }
        const date = hotelDateKey(row.date);
        const key = canonicalAvailabilityKey(roomTypeId, date);
        const current = canonicalReleases.get(key);
        if (current) {
          current.quantity += lockQty;
          current.lockIds.push(lockId);
        } else {
          canonicalReleases.set(key, {
            roomTypeId,
            roomTypeName: String(row.room_type || ''),
            date,
            quantity: lockQty,
            lockIds: [lockId]
          });
        }
        continue;
      }
      reservationLocks.push(row);
    }

    const releaseEntries = Array.from(canonicalReleases.values()).sort((a, b) =>
      a.roomTypeId - b.roomTypeId || a.date.localeCompare(b.date)
    );
    const availabilityRows = await lockCanonicalAvailabilityRows(client, releaseEntries);
    for (const release of releaseEntries) {
      const availability = availabilityRows.get(canonicalAvailabilityKey(release.roomTypeId, release.date))!;
      if (availability.reservedQty < release.quantity) {
        throw new Error(
          `INVENTORY_INTEGRITY_ERROR: sweeper underflow for room_type_id ${release.roomTypeId} on ${release.date} ` +
          `(reserved_qty=${availability.reservedQty}, release=${release.quantity})`
        );
      }
    }
    for (const release of releaseEntries) {
      await mutateCanonicalAvailabilityRow(
        client,
        availabilityRows.get(canonicalAvailabilityKey(release.roomTypeId, release.date))!,
        -release.quantity
      );
      for (const lockId of release.lockIds) {
        const deleted = await client.query('DELETE FROM availability_locks WHERE id = $1 RETURNING id', [lockId]);
        if (deleted.rowCount !== 1) {
          throw new Error(`INVENTORY_INTEGRITY_ERROR: exact expired hold deletion failed for lock ${lockId}`);
        }
      }
    }

    const reservationIds = Array.from(new Set(reservationLocks.map(row => Number(row.reservation_id)))).sort((a, b) => a - b);
    const reservations = reservationIds.length === 0
      ? { rows: [] }
      : await client.query(
          'SELECT id, status FROM reservations WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
          [reservationIds]
        );
    const reservationById = new Map<number, any>(
      reservations.rows.map((row: any): [number, any] => [Number(row.id), row])
    );
    let orphanReservationLocksDeleted = 0;
    for (const row of reservationLocks) {
      const reservationId = Number(row.reservation_id);
      if (!reservationById.has(reservationId)) orphanReservationLocksDeleted += 1;
      const deleted = await client.query('DELETE FROM availability_locks WHERE id = $1 RETURNING id', [Number(row.id)]);
      if (deleted.rowCount !== 1) {
        throw new Error(`INVENTORY_INTEGRITY_ERROR: exact reservation lock deletion failed for lock ${row.id}`);
      }
    }
    await client.query('COMMIT');
    return {
      releasedCanonicalLocks: releaseEntries.reduce((sum, release) => sum + release.lockIds.length, 0),
      releasedQuantity: releaseEntries.reduce((sum, release) => sum + release.quantity, 0),
      legacyLocksSkipped,
      reservationLocksDeleted: reservationLocks.length,
      orphanReservationLocksDeleted
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// run sweeper every minute
if (require.main === module) {
  setInterval(() => {
    sweepExpiredLocks().catch((e) => console.error(e));
  }, 60 * 1000);
}

// Sweeper for expired idempotency keys (cleanup)
async function sweepExpiredIdempotency() {
  const client = await pool.connect();
  try {
    const res = await client.query("DELETE FROM idempotency_keys WHERE expires_at <= NOW() RETURNING key, created_at");
    if (hasRows(res)) {
      console.log(`Sweeper: removed ${Number(res.rowCount ?? 0)} expired idempotency keys`);
    }
  } catch (err) {
    console.error('Error sweeping idempotency keys:', err);
  } finally {
    client.release();
  }
}

// run idempotency sweeper every hour
if (require.main === module) {
  setInterval(() => {
    sweepExpiredIdempotency().catch((e) => console.error(e));
  }, 60 * 60 * 1000);
}
