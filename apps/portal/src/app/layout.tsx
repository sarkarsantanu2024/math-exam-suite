import type { Metadata, Viewport } from 'next';
import { Messages } from '@nexvora/ui';
import { Pwa } from '@/ui/pwa';
import './globals.css';
export const metadata: Metadata = { title: { default: 'Exam Portal', template: '%s, Exam Portal' }, description: 'Run abacus, Vedic maths and school maths exams: registration, scanning, marks, ranks and certificates.', applicationName: 'Exam Portal', appleWebApp: { capable: true, title: 'Exam Portal', statusBarStyle: 'default' }, icons: { icon: '/icon-192.png', apple: '/icon-192.png' }, robots: { index: false } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content', themeColor: [{ media: '(prefers-color-scheme: light)', color: '#ffffff' }, { media: '(prefers-color-scheme: dark)', color: '#172130' }] };
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en" data-site={process.env.APP_URL?.replace(/\/+$/, '')} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: "try{var t=localStorage.theme;if(t)document.documentElement.dataset.theme=t;if(localStorage.rail)document.documentElement.dataset.rail='small'}catch(e){}" }} /></head><body>{children}<Messages /><Pwa /></body></html>;
}
