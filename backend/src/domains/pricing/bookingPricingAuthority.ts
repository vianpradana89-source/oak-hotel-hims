import type { PriceQuoteResult } from './pricingTypes';

export const CANONICAL_PRICE_QUOTE_FAILED = 'CANONICAL_PRICE_QUOTE_FAILED';

export class CanonicalPriceQuoteError extends Error {
  statusCode = 400;
  code = CANONICAL_PRICE_QUOTE_FAILED;
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalPriceQuoteError';
  }
}

export function shouldTrustFrontendRoomGross(isManualOverride: boolean): boolean {
  return Boolean(isManualOverride);
}

export function resolveAuthoritativeRoomGross(input: {
  isManualOverride: boolean;
  frontendRoomGross: unknown;
  quoteRoomSubtotal?: unknown;
  quoteAvailable?: boolean;
}): number {
  if (shouldTrustFrontendRoomGross(input.isManualOverride)) {
    return Math.max(0, Math.round(Number(input.frontendRoomGross) || 0));
  }
  if (input.quoteAvailable === false || input.quoteRoomSubtotal === undefined || input.quoteRoomSubtotal === null) {
    throw new CanonicalPriceQuoteError(
      'Tarif kamar tidak dapat dihitung. Periksa tipe kamar dan rate plan, lalu coba lagi.'
    );
  }
  const quoted = Math.round(Number(input.quoteRoomSubtotal));
  if (!Number.isFinite(quoted) || quoted < 0) {
    throw new CanonicalPriceQuoteError(
      'Tarif kamar tidak dapat dihitung. Periksa tipe kamar dan rate plan, lalu coba lagi.'
    );
  }
  return quoted;
}

export function applyManualOverrideToQuote(
  quote: PriceQuoteResult,
  canonicalRoomGross: number,
  canonicalNet: number,
  taxAmount: number,
  serviceAmount: number
): PriceQuoteResult {
  quote.room_subtotal = canonicalRoomGross;
  quote.tax_amount = taxAmount;
  quote.service_amount = serviceAmount;
  quote.grand_total = canonicalNet;
  const nights = quote.nightly_breakdown.length || 1;
  const nightlyShare = Math.round((canonicalRoomGross || canonicalNet) / nights);
  quote.nightly_breakdown.forEach((night, idx) => {
    night.final_room_rate = idx === quote.nightly_breakdown.length - 1
      ? (canonicalRoomGross || canonicalNet) - nightlyShare * (quote.nightly_breakdown.length - 1)
      : nightlyShare;
    night.total_amount = night.final_room_rate;
  });
  return quote;
}

export function commercialNetTotal(discountBase: unknown, discountAmount: unknown): number {
  return Math.max(0, Math.round(Number(discountBase) || 0) - Math.max(0, Math.round(Number(discountAmount) || 0)));
}

/**
 * Normalizes a PriceQuoteResult so that published room rates (BAR / Rate Calendar override)
 * are treated as all-in commercial room gross without adding exclusive service charge or tax on top.
 */
export function normalizeQuoteToCommercialRoomGross(quote: PriceQuoteResult): PriceQuoteResult {
  const roomGross = Math.max(0, Math.round(Number(quote.room_subtotal) || 0));
  quote.room_subtotal = roomGross;
  quote.service_amount = 0;
  quote.tax_amount = 0;
  quote.grand_total = roomGross;
  if (Array.isArray(quote.nightly_breakdown)) {
    for (const night of quote.nightly_breakdown) {
      const rate = Math.max(0, Math.round(Number(night.final_room_rate) || 0));
      night.final_room_rate = rate;
      night.service_amount = 0;
      night.tax_amount = 0;
      night.total_amount = rate;
    }
  }
  return quote;
}
