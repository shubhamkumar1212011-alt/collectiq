import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({ subsets: ['latin'] });

export const viewport: Viewport = {
  themeColor: '#0f172a',
  width: 'device-width',
  initialScale: 1,
  
  
};

export const metadata: Metadata = {
  title: 'CollectIQ',
  description: 'B2B Payment Collection & Ledger Management',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'CollectIQ',
    statusBarStyle: 'default',
  },
  icons: {
    icon: '/icon-512.png',
    apple: '/apple-touch-icon.png',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={inter.className}>{children}        <script dangerouslySetInnerHTML={{ __html: "if('serviceWorker' in navigator){window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});}" }} />
      </body>
    </html>
  );
}
