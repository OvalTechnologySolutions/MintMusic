import type { ReleaseMedia } from './release-media.js';

export type FreshnessTier = 'new_release' | 'rising' | 'established';
export interface PreviewQuery {
  sceneSlug?: string;
  city?: string;
  genre?: string;
  mood?: string;
  minBpm?: number;
  maxBpm?: number;
  freshnessTier?: FreshnessTier;
  featured?: 'true' | 'false';
  cursor?: string;
  limit?: number;
}
export interface PreviewItem extends ReleaseMedia {
  priceCents: number;
  releaseType?: 'ep' | 'album';
  releaseTitle?: string;
  tracks?: { id: string; title: string; trackNumber: number }[];
  releaseId: string;
  trackId: string | null;
  title: string;
  creatorId: string;
  artist: string;
  verified: boolean;
  syncEnabled: boolean;
  coverUrl: string | null;
  sceneSlug: string | null;
  city: string | null;
  genre: string[];
  bpm: number | null;
  mood: string[];
  freshness: FreshnessTier;
  durationMs: number;
  fullAccess: 'owned' | 'locked';
}
export interface SceneSummary { slug: string; name: string; city: string; countryCode: string; genre: string }
export interface SceneDetailResponse {
  scene: SceneSummary;
  topReleases: { id: string; title: string; creatorId: string; artist: string; listens: number }[];
  topCreators: { id: string; name: string; listens: number }[];
}
export const SONG_PRICE_CENTS = 25;
export const PREVIEW_MS = 20_000;
export interface PreviewSelectionRequest { startMs: number }
export type ProcessingState = 'pending' | 'processing' | 'ready' | 'failed';
export interface MediaStatusResponse {
  processingStatus: ProcessingState;
  previewStartMs: number;
  durationMs: number | null;
}
export interface PlaybackSessionRequest {
  releaseId: string;
  trackId?: string | null;
  kind: 'preview' | 'full';
  parentPreviewSessionId?: string;
  deviceHint?: string;
}
export interface SessionProgressRequest {
  sessionId: string;
  eventId: string;
  cumulativeMs: number;
  city?: string;
  countryCode?: string;
  sceneSlug?: string;
}
export interface RecordPlayResponse { recorded: boolean; acceptedMs: number; payoutEligible: boolean }
