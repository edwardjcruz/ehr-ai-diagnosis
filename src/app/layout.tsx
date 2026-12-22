import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './styles.css';
import './additions.css';

export const metadata: Metadata = {
  title: 'Havenchart demo: your health records in one place',
  description: 'A portfolio demo with synthetic data. Not for medical use.',
};

export const viewport: Viewport = { themeColor: '#0b3d3b' };

const FONTS =
  'https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700&family=Fraunces:opsz,wght@9..144,600;9..144,700&display=swap';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href={FONTS} rel="stylesheet" />
      </head>
      <body>{children}</body>
    </html>
  );
}
