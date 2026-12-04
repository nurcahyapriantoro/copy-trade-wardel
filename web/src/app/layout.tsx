import type { Metadata } from 'next';
import { Bebas_Neue, Inter, Inter_Tight } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-ui-face',
});

const interTight = Inter_Tight({
  subsets: ['latin'],
  weight: ['200', '300', '400'],
  variable: '--font-display-face',
});

const bebasNeue = Bebas_Neue({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-banner-face',
});

export const metadata: Metadata = {
  title: 'Trading Portfolio — Bybit Copy Trade',
  description: 'Realtime Bybit futures portfolio mirroring trade.syahbintang.site.',
  robots: 'noindex, nofollow',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${interTight.variable} ${bebasNeue.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
