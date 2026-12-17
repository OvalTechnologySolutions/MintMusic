export type CatalogRelease = {
  creatorId: string; releaseId: string; artist: string; title: string; coverUrl: string | null;
  priceCents: number; genres: string[]; city?: string; country?: string;
  tracks: { trackId: string | null; city?: string | null; genres?: string[]; title: string; kind: 'full' | 'preview' | null }[];
};

const names: Record<string, string> = {
  'hip-hop': 'Hip-Hop/Rap', alte: 'Alté', 'k-pop': 'K-Pop', reggaeton: 'Reggaetón', rnb: 'R&B', 'r&b and soul': 'R&B and Soul',
};
export const genreName = (value: string) => (Object.hasOwn(names, value) ? names[value] : undefined) ?? value.charAt(0).toUpperCase() + value.slice(1);
const standardGenres = ['pop', 'rock', 'hip-hop', 'r&b and soul', 'electronic', 'country', 'jazz', 'funk', 'blues',
  'classical', 'folk', 'latin', 'reggae', 'afrobeats', 'alte', 'amapiano', 'dance', 'disco', 'experimental', 'garage', 'gospel',
  'grime', 'house', 'indie', 'k-pop', 'metal', 'punk', 'reggaeton', 'rnb', 'soul', 'techno', 'world'];
export function genreKey(value: string) {
  const key = value.trim().replace(/\s+/g, ' ').toLowerCase();
  if (['hip hop', 'hip-hop/rap', 'rap'].includes(key)) return 'hip-hop';
  if (key === 'r&b') return 'rnb';
  if (key === 'alté') return 'alte';
  if (key === 'reggaetón') return 'reggaeton';
  return key;
}
export function genreOptions(extra: string[]) {
  return [...new Set([...standardGenres, ...extra].map(genreKey))].sort((a,b) => genreName(a).localeCompare(genreName(b)));
}

const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\p{L}\p{N}]/gu, '');
const regions = new Intl.DisplayNames(['en'], { type: 'region' });

export function searchCatalog(items: CatalogRelease[], query: string) {
  const words = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  return items.flatMap(release => {
    const { artist, city, country, genres, title } = release;
    const region = country && /^[A-Z]{2}$/.test(country) ? regions.of(country) : '';
    return release.tracks.filter(track => {
      const tags = track.genres?.length ? track.genres : genres;
      const fields = [artist, title, track.title, track.city ?? city, country, region, ...tags, ...tags.map(genreName)].map(value => normalize(value ?? ''));
      return words.every(word => fields.some(field => field.includes(word)));
    }).map(track => ({ release, track }));
  });
}
