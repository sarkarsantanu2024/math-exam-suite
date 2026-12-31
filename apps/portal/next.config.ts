import { config } from 'dotenv';
import path from 'node:path';
import type { NextConfig } from 'next';
const root = path.resolve(import.meta.dirname, '../..');
config({ path: path.join(root, '.env'), quiet: true }); // one .env for the whole suite
if (process.env.MATHSCAN_STORAGE_DIR && !path.isAbsolute(process.env.MATHSCAN_STORAGE_DIR)) process.env.MATHSCAN_STORAGE_DIR = path.join(root, process.env.MATHSCAN_STORAGE_DIR);

const csp = ["default-src 'self'", "img-src 'self' blob: data:", "style-src 'self' 'unsafe-inline'", `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"}`, "connect-src 'self'", "media-src 'self' blob:", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'self'", "object-src 'none'"].join('; ');
export default {
  transpilePackages: ['@suite/core', '@suite/mathscan-portal', '@nexvora/mathscan', '@nexvora/print', '@nexvora/ui'],
  serverExternalPackages: ['pg', 'pdfkit', 'exceljs', '@prisma/client', '@prisma/adapter-pg', 'better-auth'],
  turbopack: { root }, outputFileTracingRoot: root, poweredByHeader: false, devIndicators: false,
  experimental: { serverActions: { bodySizeLimit: '10mb' } },
  // the address Vercel gives works too, but people belong on the app's own one: sign-in, installed app and links stay together there
  redirects: async () => (process.env.APP_URL?.startsWith('https') ? [{ source: '/:path((?!api/|_next/|sw\\.js).*)', has: [{ type: 'host', value: 'exam-portal-plum-two.vercel.app' }], destination: `${process.env.APP_URL.replace(/\/+$/, '')}/:path`, permanent: false }] : []),
  headers: async () => [{ source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }, { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' }, ...(process.env.APP_URL?.startsWith('https') ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : [])] }, { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] }],
} satisfies NextConfig;
