export const SYNC_PRICES = { creator: 3500, commercial: 10000 } as const;
export const EDITION_LIMITS = {
  discovery: { minPrice: 199, maxPrice: 499, minSupply: 100, maxSupply: 500 },
  core: { minPrice: 799, maxPrice: 1499, minSupply: 25, maxSupply: 100 },
} as const;
export const DROP_CENTS = 25;
export const SUPPORTER_CENTS = 599;
export const TERMS_VERSION = 'alpha-1';
export type MoneyMicros = string;
export type LedgerEnvironment = 'sandbox' | 'live';
export type TransactionKind = 'top_up' | 'drop_purchase' | 'sync_purchase' | 'edition_primary' | 'edition_resale' | 'subscription_charge' | 'pool_distribution' | 'pool_refund' | 'reversal';
export type SyncTier = keyof typeof SYNC_PRICES;
export type EditionTier = keyof typeof EDITION_LIMITS;
export interface WalletDto {
  currency: 'usd';
  environment: LedgerEnvironment;
  spendingMicros: MoneyMicros;
  earningsMicros: MoneyMicros;
}
export interface WalletTransactionDto {
  id: string;
  kind: TransactionKind;
  environment: LedgerEnvironment;
  grossMicros: MoneyMicros;
  deltaMicros: MoneyMicros;
  createdAt: string;
  referenceId?: string;
}
export interface WalletResult { transaction: WalletTransactionDto; wallet: WalletDto }
export interface TopUpRequest { amountCents: 500 | 1000 }
export type TopUpResponse = WalletResult | { sessionId: string; checkoutUrl: string | null };
export interface WalletEarnings {
  grossMicros: MoneyMicros;
  netMicros: MoneyMicros;
  byChannel: Partial<Record<TransactionKind, MoneyMicros>>;
}
export interface ReleaseRightsRequest {
  attested: true;
  termsVersion: string;
  splits: { beneficiaryId: string; shareBps: number }[];
}
export interface CreateDropRequest {
  title: string;
  description?: string;
  mediaAssetId: string;
  coverUrl?: string;
  genreTags?: string[];
  rights: ReleaseRightsRequest;
}
export interface DropSummary { id: string; title: string; creatorId: string; coverUrl: string | null; priceCents: number }
export interface DropPurchaseResponse extends WalletResult {
  purchase: { id: string; releaseId: string; amountCents: number; purchasedAt: string; walletTransactionId: string };
}
export interface SyncOffersResponse {
  releaseId: string;
  termsVersion: string;
  tiers: { tier: SyncTier; priceCents: number; grant: string }[];
}
export interface LicenseRequest {
  releaseId: string;
  trackId?: string;
  tier: SyncTier;
  licenseeName: string;
  projectName: string;
  intendedUse: string;
  acceptedTermsVersion: string;
}
export interface LicenseSummary {
  id: string;
  releaseId: string;
  trackId: string | null;
  tier: SyncTier;
  priceCents: number;
  licenseCode: string;
  issuedAt: string;
  receiptPath: string;
}
export interface LicensePurchaseResponse extends WalletResult { license: LicenseSummary }
export interface LicenseReceipt {
  notice: string;
  licenseCode: string;
  issuedAt: string;
  title: string;
  creatorId: string;
  tier: SyncTier;
  grant: string;
  licenseeName: string;
  projectName: string;
  intendedUse: string;
  termsVersion: string;
  rightsVersion: string;
  priceCents: number;
  currency: 'usd';
  environment: LedgerEnvironment;
  transactionId: string;
  artistMicros: MoneyMicros;
  platformMicros: MoneyMicros;
}
export interface CreateSeriesRequest {
  releaseId: string;
  title: string;
  tier: EditionTier;
  supply: number;
  primaryPriceCents: number;
  perks: string[];
}
export interface SeriesSummary extends CreateSeriesRequest { id: string; available: number }
export interface ListingDto { id: string; editionId: string; priceCents: number; status: 'active' | 'sold' | 'cancelled'; createdAt: string }
export interface EditionDto { id: string; seriesId: string; serialNumber: number; supply: number; acquiredAt: string | null; transferCount: number }
export interface CreateListingRequest { editionId: string; priceCents: number }
export interface EditionPurchaseRequest { expectedPriceCents: number }
export interface EditionPurchaseResponse extends WalletResult { edition: EditionDto }
export interface EditionDetailResponse {
  edition: EditionDto;
  activeListing?: ListingDto;
  provenance: { collector: string; priceCents: number; createdAt: string }[];
}
export interface SupporterPeriodDto {
  id: string;
  periodStart: string;
  periodEnd: string;
  poolMicros: MoneyMicros;
  status: 'open' | 'settled' | 'refunded';
}
export interface SupporterSubscriptionDto {
  id: string;
  status: 'active' | 'past_due' | 'cancelled';
  priceCents: number;
  periodStart: string;
  periodEnd: string;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
}
export interface SupporterStatusResponse {
  subscription: SupporterSubscriptionDto | null;
  pool: SupporterPeriodDto | null;
  allocationPreview: { releaseId: string; amountMicros: MoneyMicros; eligibleMs: string }[];
}
export interface SubscribeResponse extends WalletResult { subscription: SupporterSubscriptionDto; pool: SupporterPeriodDto }
export function formatUsdMicros(value: MoneyMicros): string {
  const amount = BigInt(value);
  const absolute = amount < 0n ? -amount : amount;
  const cents = (absolute + 5000n) / 10000n;
  const sign = amount < 0n && cents !== 0n ? '-' : '';
  return `${sign}$${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}
