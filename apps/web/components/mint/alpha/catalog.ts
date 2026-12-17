export type CatalogRelease = {
  creatorId: string; releaseId: string; artist: string; title: string; coverUrl: string | null;
  priceCents: number; genres: string[]; city?: string; country?: string;
  tracks: { trackId: string | null; title: string; kind: 'full' | 'preview' | null }[];
};

const names: Record<string, string> = {
  'hip-hop': 'Hip-Hop/Rap', alte: 'Alté', 'k-pop': 'K-Pop', reggaeton: 'Reggaetón', rnb: 'R&B',
};
export const genreName = (value: string) => names[value] ?? value.charAt(0).toUpperCase() + value.slice(1);
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\p{L}\p{N}]/gu, '');
const regions = new Intl.DisplayNames(['en'], { type: 'region' });

export function searchCatalog(items: CatalogRelease[], query: string) {
  const words = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  return items.flatMap(release => {
    const { artist, city, country, genres, title } = release;
    const region = country && /^[A-Z]{2}$/.test(country) ? regions.of(country) : '';
    const fields = [artist, title, city, country, region, ...genres, ...genres.map(genreName)].map(value => normalize(value ?? ''));
    return release.tracks.filter(track => {
      const song = normalize(track.title);
      return words.every(word => song.includes(word) || fields.some(field => field.includes(word)));
    }).map(track => ({ release, track }));
  });
}
