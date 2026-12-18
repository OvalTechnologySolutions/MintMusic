import type { ReleaseMedia } from './release-media.js';

export interface CollectionItem extends ReleaseMedia {
  hidden?: boolean;
  purchaseId?: string;
  giftId?: string;
  amountCents?: number;
  gifted?: boolean;
  releaseId: string;
  title: string;
  type: string;
  coverUrl?: string | null;
  priceCents: number;
  tracks?: { id: string; title: string; trackNumber: number }[];
  trackId?: string | null;
  creatorName: string;
  purchasedAt: string;
}

export type LikedSong = Omit<CollectionItem, 'purchasedAt'> & { type: 'preview' | 'single'; savedAt: string };

export interface PlaybackTokenRequest {
  releaseId: string;
  trackId?: string;
  drmSystem?: 'widevine' | 'fairplay';
  deviceHint?: string;
}

export interface PlaybackTokenResponse {
  recordingId?: string;
  previewStartMs: number;
  sessionId: string;
  streamUrl: string;
  expiresAt: string;
  mimeType: string;
  /** Present when multi-DRM packaging is complete */
  drm?: {
    system: 'widevine' | 'fairplay';
    manifestUrl: string;
    licenseUrl: string;
    contentId: string;
    fairplayCertificateUrl?: string;
  };
}
