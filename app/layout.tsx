import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { ThemeProvider } from '@/components/providers/theme-provider';
import { AppProvider } from '@/components/providers/app-provider';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-plus-jakarta',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'P2P Monitor',
  description:
    'Serverless, browser-based peer-to-peer device monitoring platform powered by WebRTC, Web Crypto API, IndexedDB, and OPFS.',
  openGraph: {
    title: 'P2P Monitor',
    description:
      'Serverless, browser-based peer-to-peer device monitoring platform powered by WebRTC, Web Crypto API, IndexedDB, and OPFS.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'P2P Monitor',
    description:
      'Serverless, browser-based peer-to-peer device monitoring platform powered by WebRTC, Web Crypto API, IndexedDB, and OPFS.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`dark ${plusJakarta.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="font-sans min-h-screen overflow-x-hidden" suppressHydrationWarning>
        <ThemeProvider>
          <AppProvider>{children}</AppProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
