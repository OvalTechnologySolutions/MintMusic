import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { PublicEpkResponse } from '@mintmusic/shared';
import { MintMusicLogo } from '@/components/mint/brand/MintMusicLogo';
import { BookingForm } from '@/components/mint/alpha/BookingForm';
import { webConfig } from '@/lib/config';
import '@/components/mint/alpha/alpha.css';

export default async function PressKit({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!/^[a-z0-9-]+$/.test(slug) || slug === 'me') notFound();
  const result = await fetch(webConfig.apiUrl + '/v1/epks/' + slug, { cache: 'no-store' });
  if (result.status === 404) notFound();
  if (!result.ok) throw new Error('Press kit unavailable');
  const { epk, artist, releases, metrics }: PublicEpkResponse = await result.json();
  return <main className="alpha"><header><Link href="/"><MintMusicLogo /></Link><small>Electronic press kit</small></header>
    <small>{artist.city} {artist.verified && '· Human verified'}</small><h1>{artist.displayName}</h1>
    <h2>{epk.headline}</h2><p>{epk.bio}</p>
    <div className="alpha-grid"><article><small>Top cities · 30 days</small>
      {metrics.cities.map(row => <p key={row.city + row.countryCode}>{row.city} · {row.listeners} listeners</p>)}
      {metrics.cities.length === 0 && <p>Not enough listeners to publish city totals.</p>}
      <h2>Releases</h2>{releases.map(row => <p key={row.id}>{row.title} {row.syncEnabled && <Link href={'/?license=' + row.id}>License ↗</Link>}</p>)}
      {epk.highlights?.map(value => <p key={value}>{value}</p>)}
      {epk.pressLinks?.map(link => <p key={link.url}><a href={link.url}>{link.label} ↗</a></p>)}
      {epk.pressPhotos?.map((url, index) => <p key={url}><a href={url}>Press photo {index + 1} ↗</a></p>)}
      {epk.techRider && <p>{epk.techRider}</p>}{epk.techRiderUrl && <a href={epk.techRiderUrl}>Technical rider ↗</a>}
    </article>{epk.bookingEnabled && <BookingForm slug={slug} />}</div>
  </main>;
}
