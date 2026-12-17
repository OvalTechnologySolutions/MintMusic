export type AlphaRole = 'listener' | 'artist' | 'buyer';
export type AlphaPlan = 'free' | 'supporter' | 'artist_pro' | 'creators';
export const mintPlans = {
  supporter: { name: 'Mint Collector', cents: 599 },
  artist_pro: { name: 'Mint Artist', cents: 1199 },
  creators: { name: 'Mint Creator', cents: 1799 },
} as const;

export function mintAccess(roles: readonly AlphaRole[]) {
  const artist = roles.includes('artist');
  const collector = roles.includes('listener');
  const both = artist && collector;
  const current = both ? mintPlans.creators : artist ? mintPlans.artist_pro : collector ? mintPlans.supporter : null;
  return { artist, collector, both, current, upgradeCents: mintPlans.creators.cents - (current?.cents ?? 0) };
}
export interface AlphaContext {
  walkthroughComplete: boolean;
  artistProUntil?: string | null;
  supporter?: boolean;
  mode: 'sandbox' | 'live';
  sandbox: boolean;
  member: boolean;
  cohort: string | null;
  allowedRoles: AlphaRole[];
  activeRole: AlphaRole | null;
}
export interface RedeemInviteRequest { code: string; plan?: AlphaPlan }
export interface AlphaInviteRequest { cohort: string; expiresAt: string; email?: string; allowedRoles?: AlphaRole[] }
export interface AlphaInviteResponse { inviteId: string; expiresAt: string; token: string }
export interface AlphaEventBatch {
  events: { eventId: string; name: 'preview_ready' | 'preview_error' | 'drop_view' | 'scene_join'; releaseId?: string; elapsedMs?: number }[];
}
export interface FeedbackRequest {
  category: 'bug' | 'feature' | 'usability' | 'other';
  screen?: string;
  message: string;
  rating?: number;
  clientVersion?: string;
  codes?: string[];
}
export interface FeedbackDto extends FeedbackRequest {
  id: string;
  status: 'new' | 'triaged' | 'resolved';
  createdAt: string;
}
export interface VerificationRequest {
  proofAssetId?: string;
  proofProfileUrl?: string;
  attested: true;
  attestationVersion: string;
}
export interface VerificationSummary {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  reviewedAt: string | null;
  reviewReason: string | null;
  createdAt: string;
}
export interface VerificationReview extends VerificationSummary {
  creatorId: string;
  proofProfileUrl: string | null;
  proofUrl?: string;
}
export interface CreatorProfileInput {
  displayName: string;
  bio?: string;
  city?: string;
  countryCode?: string;
  sceneSlug?: string;
  genreTags?: string[];
}
export interface EpkInput {
  slug: string;
  headline?: string | null;
  bio?: string | null;
  techRider?: string | null;
  techRiderUrl?: string | null;
  pressLinks?: { label: string; url: string }[];
  pressPhotos?: string[];
  highlights?: string[];
  published: boolean;
  bookingEnabled: boolean;
}
export interface BookingInquiryRequest {
  contactName: string;
  email: string;
  organization?: string | null;
  city?: string | null;
  eventDate?: string | null;
  budgetCents?: number | null;
  message: string;
}
export interface BookingInquiryDto extends BookingInquiryRequest {
  id: string;
  status: 'new' | 'contacted' | 'accepted' | 'declined' | 'archived';
  createdAt: string;
}
export interface DemandMetrics {
  periodDays: number;
  cities: { city: string; countryCode: string; listeners: number }[];
  countries: { countryCode: string; listeners: number }[];
  previewStarts: number;
  conversions: number;
}
export interface PublicEpkResponse {
  epk: EpkInput & { creatorId: string };
  artist: { displayName: string; verified: boolean; city?: string | null; countryCode?: string | null; sceneSlug?: string | null };
  releases: { id: string; title: string; coverUrl: string | null; priceCents: number; syncEnabled: boolean; syncTiers: ('creator' | 'commercial')[]; offerType: 'standard' | 'micro_drop' }[];
  metrics: DemandMetrics;
}
