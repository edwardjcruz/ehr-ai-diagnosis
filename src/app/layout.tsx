import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Havenchart | Your health records in one place',
  description: 'A portfolio demo with synthetic data. Not for medical use.',
};

export const viewport: Viewport = { themeColor: '#0b3d3b' };

const FONTS = 'https://fonts.googleapis.com/css2?family=DM+Mono&family=Figtree:wght@400;500;600;700&display=swap';
// The logo has its own fonts. Only its letters are loaded.
const LOGO_FONTS =
  'https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,700&family=Fraunces:opsz,wght@9..144,600&text=havencrt&display=swap';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href={FONTS} rel="stylesheet" />
        <link href={LOGO_FONTS} rel="stylesheet" />
      </head>
      <body>{children}</body>
    </html>
  );
}
