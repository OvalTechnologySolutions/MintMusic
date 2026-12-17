import { alphaRoute } from '@/lib/alpha-bff';

export const POST = alphaRoute('catalog/releases/:id/assets/:kind/complete', 'artist');
