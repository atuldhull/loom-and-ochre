import { TrustedTypesBootstrap } from '@repo/ui/security';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';

import './console.css';
import { ConsoleBanners } from './console-banners';

/**
 * The root layout owns `<html>`, `<body>` and — since phase 31d — the two banners `SEC-ADM-06`
 * and AC-02.3 require on **every** Console page. There is still no header, no navigation and no
 * wordmark: `SEC-260` puts zero third-party scripts, zero CDN fonts and zero analytics on this
 * origin, and phase 40 owns the Console shell.
 *
 * `<ConsoleBanners />` renders nothing for an unauthenticated caller or an unfinished setup, so
 * `/signin` and `/setup` are exactly what they were. Reading the cookie here makes every page in
 * this app dynamic, which all three of them already were (`force-dynamic`, for the nonce).
 *
 * The title is deliberately generic. It is not the brand name and not "Console": the tab of a
 * page a stranger reaches is one more thing that must not confirm what they found (`SEC-204`).
 */
export const metadata: Metadata = {
  title: 'Sign in',
  robots: { index: false, follow: false },
};

/** A11Y-210 / NN-06: pinch-zoom is never disabled. No `maximum-scale`, no `user-scalable=no`. */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Phase 49A: the per-response CSP nonce the proxy minted for React-rendering console responses
  // (`x-nonce`). Every page this layout renders (the ceremony pages, the shell) carries one; the
  // nonce-free frozen 404 is a `Response`, not React, so it never reaches here. Trusted Types is
  // ENFORCING on the admin origin from the first commit (§2.3) — this installs the `default` policy.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en-IN">
      <body>
        <TrustedTypesBootstrap nonce={nonce} />
        <ConsoleBanners />
        {children}
      </body>
    </html>
  );
}
