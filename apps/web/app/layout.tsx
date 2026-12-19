import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Providers } from "../providers";
import NativeAppBridge from "./components/NativeAppBridge";

const outfit = localFont({
  src: './fonts/outfit-latin-wght-normal.woff2',
  variable: '--font-outfit',
  weight: '100 900',
});
const inter = localFont({
  src: './fonts/inter-latin-wght-normal.woff2',
  variable: '--font-inter',
  weight: '100 900',
});

export const metadata: Metadata = {
  applicationName: 'mintmusic',
  title: {
    default: 'mintmusic — fresh pressings, every day.',
    template: '%s | mintmusic',
  },
  description:
    'Discover music by city, hear 20-second previews and collect exclusive recordings.',
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'https://mintmusic.ai'),
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icons/icon-192.png?v=leaf', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png?v=leaf', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-icon.png?v=leaf', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    title: 'mintmusic',
    statusBarStyle: 'black-translucent',
  },
  formatDetection: {
    telephone: false,
  },
  openGraph: {
    siteName: 'mintmusic',
    type: 'website',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  themeColor: '#0A0A0B',
  colorScheme: 'dark',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${outfit.variable} ${inter.variable} antialiased`}
      >
        <Providers>
          <NativeAppBridge />
          {children}
        </Providers>
      </body>
    </html>
  );
}
