import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/inter/opsz.css';
import './globals.css';
import './accounts.css';

export const metadata: Metadata = { title: 'Cambio', description: 'The memory card game, online.' };
export const viewport: Viewport = { themeColor: '#050707' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><body>{children}</body></html>;
}
