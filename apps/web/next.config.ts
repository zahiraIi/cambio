import type { NextConfig } from 'next';

const securityHeaders = {
  // Nobody may show the site inside their own page.
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export default {
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: ['@electric-sql/pglite'],
  headers: async () => [{
    source: '/:path*', headers: Object.entries(securityHeaders).map(([key, value]) => ({ key, value })),
  }],
} satisfies NextConfig;
