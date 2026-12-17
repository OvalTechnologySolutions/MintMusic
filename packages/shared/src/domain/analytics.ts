export interface CreatorPerformanceDashboard {
  periodDays: number;
  totalSales: number;
  revenueCents: number;
  totalListens: number;
  uniqueListeners: number;
  topReleases: Array<{
    releaseId: string;
    title: string;
    sales: number;
    listens: number;
  }>;
  listensBySource: Record<string, number>;
}

export interface RecordPlayRequest {
  sessionId?: string;
  eventId?: string;
  cumulativeMs?: number;
  city?: string;
  countryCode?: string;
  sceneSlug?: string;
  kind?: 'preview' | 'full';
  eventType?: 'start' | 'progress' | 'complete' | 'expand' | 'skip';
  releaseId: string;
  source: 'collection' | 'discovery' | 'radio' | 'feed';
  listenedMs: number;
  deviceType?: string;
}
