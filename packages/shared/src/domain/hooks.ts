import type { ReleaseMedia } from './release-media.js';

export type FreshnessTier = 'new_release' | 'rising' | 'established';
export interface HookQuery {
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
export interface HookItem extends ReleaseMedia {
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
  coverUrl: string | null;
  sceneSlug: string | null;
  city: string | null;
  genre: string[];
  bpm: number | null;
  mood: string[];
  freshness: FreshnessTier;
  hookUrl: string;
  expiresAt: string;
  durationMs: 15000;
  fullAccess: 'public' | 'owned' | 'locked';
}
export interface SceneSummary { slug: string; name: string; city: string; countryCode: string; genre: string }
export interface SceneDetailResponse {
  scene: SceneSummary;
  topReleases: { id: string; title: string; creatorId: string; artist: string; listens: number }[];
  topCreators: { id: string; name: string; listens: number }[];
}
export interface HookSelectionRequest { hookStartMs: number; hookEndMs: number }
export type ProcessingState = 'pending' | 'processing' | 'ready' | 'failed';
export interface MediaStatusResponse {
  processingStatus: ProcessingState;
  hookStatus: ProcessingState | null;
  hookRevision: number;
  durationMs: number | null;
  hookError: string | null;
}
export interface PlaybackSessionRequest {
  releaseId: string;
  trackId?: string | null;
  kind: 'hook' | 'full';
  parentHookSessionId?: string;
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
