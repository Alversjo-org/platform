import type { MetadataRoute } from 'next';

/**
 * Makes "Add to Home Screen" (iPhone) and "Install app" (Android) open Alversjö as its own app:
 * full screen without browser bars, with our icon and name. The home-screen app keeps its own
 * sign-in, separate from the browser's, on iPhone.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Alversjö',
    short_name: 'Alversjö',
    description: 'Alversjö is a place for co-creation and exploration, in close collaboration with nature and wildlife.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f4f0e6',
    theme_color: '#f4f0e6',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
