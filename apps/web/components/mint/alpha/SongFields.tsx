import { useId } from 'react';
import { genreName, genreOptions } from './catalog';

export function SongFields({ city, genre, genres = [] }: { city?: string | null; genre?: string; genres?: string[] }) {
  const list = useId();
  return <>
    <label>City<input name="city" autoComplete="address-level2" required maxLength={100} placeholder="Enter a city" defaultValue={city ?? ''} /></label>
    <label>Genre<input name="genre" list={list} autoComplete="off" required maxLength={80} placeholder="Choose or type a genre"
      defaultValue={genre && genreName(genre)} /></label>
    <datalist id={list}>{genreOptions(genres).map(value => <option key={value} value={genreName(value)} />)}</datalist>
  </>;
}
