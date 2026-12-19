import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'mintmusic — fresh pressings, every day.',
    short_name: 'mintmusic',
    description: 'Discover music by city, hear 20-second previews and collect exclusive recordings.',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    display_override: ['window-controls-overlay', 'standalone', 'minimal-ui'],
    orientation: 'any',
    background_color: '#0A0A0B',
    theme_color: '#0A0A0B',
    categories: ['music', 'entertainment'],
    icons: [
      {
        src: '/icons/icon-192.png?v=leaf',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png?v=leaf',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-512.png?v=leaf',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
