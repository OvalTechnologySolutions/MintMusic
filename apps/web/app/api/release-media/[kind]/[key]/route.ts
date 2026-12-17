import { alphaRoute } from '@/lib/alpha-bff';

export const GET = alphaRoute('release-media/:kind/:key', 'public');
