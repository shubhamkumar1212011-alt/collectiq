import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'CollectIQ',
    short_name: 'CollectIQ',
    description: 'B2B Payment Collection & Ledger Management',
    id: '/',
    orientation: 'portrait-primary',
    categories: ['business', 'finance', 'productivity'],
    start_url: '/protected',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0f172a',
    icons: [
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
      {
        src: '/apple-touch-icon.png',
        sizes: '180x180',
        type: 'image/png',
      },
    ],
  };
}
