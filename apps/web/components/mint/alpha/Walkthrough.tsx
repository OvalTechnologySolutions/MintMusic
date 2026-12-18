import { useEffect } from 'react';

const steps = {
  'Mint Player': ['Welcome to mintmusic', 'Preview a song for 20 seconds. Collect it for $0.25 to keep listening, or tap the heart to save it.'],
  Discover: ['Find your sound', 'Try an artist, song, genre or city. Play a result to hear it in the same player.'],
  Collection: ['Keep your favorites', 'Tap the heart to save a song in Liked. Once you collect it, the full track plays everywhere.'],
  Market: ['Explore limited editions', 'Open an edition to see its artwork, price and how many are left.'],
  'Artist Dashboard': ['Meet your Artist Dashboard', 'Check your follower count, review earnings and manage your press kit here.'],
  'Artist page': ['Your public page', 'Preview your page as a collector. Add links, choose which drops to show and set your previews.'],
  'Drop music': ['Share a release', 'Choose a single, EP or album. Add your cover art and pick a 20-second preview for Discover.'],
  'Merch & physical': ['Set up a merch drop', 'Link vinyl, CDs or merch to a published release and add a link to your shop.'],
  Account: ['Make it yours', 'Tap the avatar beside your balance to set your username, add a photo and city, and feature songs from your collection. Replay this tour anytime in Account.'],
};

type Tab = keyof typeof steps;
const listening: Tab[] = ['Mint Player', 'Collection', 'Discover', 'Market'];
const creating: Tab[] = ['Artist Dashboard', 'Artist page', 'Drop music', 'Merch & physical'];

export function Walkthrough({ tab, approved, collector, navigate, dismiss, setup }: {
  setup: () => void;
  tab: Tab; approved: boolean; collector: boolean; navigate: (tab: Tab, artist: boolean) => void; dismiss: () => void;
}) {
  const route: Tab[] = [...(collector ? listening : []), ...(approved ? creating : []), 'Account'];
  const index = route.indexOf(tab);
  const finishArtist = approved && tab === 'Account';
  const [title, tip] = finishArtist ? ['Set up your profile', 'Add a photo, bio and links to My profile. Review them on your artist page before publishing.'] : steps[tab];
  function go(destination: Tab) {
    navigate(destination, !collector || creating.includes(destination));
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) dismiss();
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [dismiss]);

  return <aside className="mint-tour" aria-label="Getting started">
    <div aria-live="polite" aria-atomic="true">
      <small>Quick tour · {index + 1} of {route.length}</small>
      <h2>{title}</h2>
      <p>{tip}</p>
    </div>
    <div className="tour-actions">
      <button className="tour-skip" onClick={dismiss}>Skip tour</button>
      {index > 0 && <button onClick={() => go(route[index - 1])}>Back</button>}
      <button className="primary" onClick={() => {
        if (index + 1 < route.length) go(route[index + 1]);
        else if (finishArtist) { dismiss(); navigate('Artist page', true); setup(); }
        else { dismiss(); go(route[0]); }
      }}>{finishArtist ? 'Set up My profile' : index + 1 === route.length ? 'Finish' : 'Next →'}</button>
    </div>
  </aside>;
}
