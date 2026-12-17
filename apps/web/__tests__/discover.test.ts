import { expect, it } from 'vitest';
import { searchCatalog, type CatalogRelease } from '../components/mint/alpha/catalog';

const release: CatalogRelease = {
  creatorId: 'artist', releaseId: 'a', priceCents: 0, artist: 'Indigo Garden', title: 'Coastal Hours', genres: ['alte'], city: 'Lagos', country: 'NG', coverUrl: null,
  tracks: [{ trackId: '1', title: 'Dawn', kind: 'preview' }, { trackId: '2', title: 'Low Tide', kind: 'full' }],
};
it.each(['indigo', 'ALTÉ', 'Lagos', 'Nigeria', 'Coastal Hours'])('matches %s across the release', query => {
  expect(searchCatalog([release], query)).toHaveLength(2);
});
it('combines search terms and finds individual album tracks', () => {
  expect(searchCatalog([release], 'lagos low tide')[0].track.trackId).toBe('2');
  expect(searchCatalog([release], 'lagos unknown')).toHaveLength(0);
});
it.each(['rap','Hip-Hop/Rap','hip hop'])('supports %s as a genre', query => {
  expect(searchCatalog([{ ...release, genres: ['hip-hop'] }], query)).toHaveLength(2);
});
