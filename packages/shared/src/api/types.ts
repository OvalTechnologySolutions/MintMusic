import type { ArtistProfile, ArtistProfileUpdate } from '../artist/profile.js';

export interface ApiErrorBody {
  error: string;
  code?: string;
  message?: string;
  requestId?: string;
  details?: string[];
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  version: string;
  service: 'mintmusic-api';
}

export interface GetArtistProfileResponse {
  profile: ArtistProfile | null;
}

export interface PutArtistProfileRequest extends ArtistProfileUpdate {}

export interface PutArtistProfileResponse {
  profile: ArtistProfile;
}

/** Future: releases, MusicMoments, brand opportunities */
export type FeatureFlag =
  | 'releases'
  | 'music_moments'
  | 'brand_marketplace'
  | 'analytics';

export interface ApiCapabilitiesResponse {
  version: string;
  mode?: 'sandbox' | 'live';
  providers?: Record<string, boolean>;
  features: Record<FeatureFlag, 'planned' | 'beta' | 'live'> & Partial<Record<'previews' | 'scenes' | 'verification' | 'epk' | 'wallet' | 'sync' | 'drops' | 'market' | 'supporter' | 'alpha', 'planned' | 'beta' | 'live'>>;
}

export interface Page<T> { items: T[]; nextCursor?: string }
