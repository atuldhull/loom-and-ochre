import { TrustedTypesBootstrap } from '@repo/ui/security';
import { settingsRepository } from '@repo/db/repositories/settings';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';

import { env } from '../env';
import { fraunces, inter } from './fonts';
import './globals.css';

/** The `<html lang>`: US English for the US studio, Indian English otherwise. */
const PAGE_LANG = env.NEXT_PUBLIC_DEFAULT_CURRENCY === 'USD' ? 'en-US' : 'en-IN';

// 34g / NN-07: the default title is the shop name, a `Setting` read live here (never the deleted
// brand env var). Each route's own `generateMetadata` overrides this; `brandName()` never returns
// empty, so even this fallback title is never blank.
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: await settingsRepository.brandName(),
    description: 'Handmade paintings, wool and crochet, toys and home decor from a single studio.',
  };
}

/**
 * A11Y-210 / NN-06: **pinch-zoom is never disabled.** `maximum-scale` and `user-scalable=no` are
 * banned outright — not discouraged, banned. If either ever appears here, the phase has failed.
 */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

/**
 * Phase 15e §2.1.2 — the runtime half of uniform image degradation.
 *
 * `error` events do not bubble, and React only ever hears the ones fired AFTER hydration — but a
 * dead media host fails an image in milliseconds, long before hydration. This listener is
 * installed in the capture phase during document parse, so it catches every image that fails at
 * any point in the page's life. It stamps `data-image-failed`; `styles.css` hides the element and
 * the ImageFrame motif behind it becomes the page. No broken-image icon, no spilling alt text.
 *
 * It also records the failed URL on `window.__loMediaErrors`, which the PDP gallery reads back on
 * mount to decide whether to show its one quiet "the photographs aren't loading" line. That list
 * used to be populated by the gallery's own inline script; there is one mechanism now, not two.
 */
const IMAGE_ERROR_CAPTURE_SCRIPT =
  '(function(){var w=window;w.__loMediaErrors=w.__loMediaErrors||[];' +
  "document.addEventListener('error',function(e){var t=e.target;" +
  "if(t&&t.tagName==='IMG'){t.setAttribute('data-image-failed','');" +
  'if(t.currentSrc){w.__loMediaErrors.push(t.currentSrc)}}},true);})();';

/**
 * The root layout owns `<html>`, `<body>`, the fonts and the stylesheet — and nothing else. The
 * shell (skip link, header, main, footer) belongs to the `(storefront)` group layout, because the
 * root `not-found.tsx` must render OUTSIDE that group: Next only reaches the root `not-found` for
 * an unmatched URL, which is the entire point of FR-BRD-003.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  // Phase 49A: the per-response CSP nonce the proxy minted (`x-nonce`). Reading it makes the layout
  // dynamic, which every storefront route already is (`force-dynamic`, for exactly this reason). It
  // stamps our two inline scripts so the strict nonce CSP does not refuse them.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    // SEO-20: the page language follows the market — `en-US` for the US studio (USD), `en-IN`
    // for an Indian one (where the lakh grouping in `₹1,20,000` follows from it).
    <html lang={PAGE_LANG} className={`${fraunces.variable} ${inter.variable}`}>
      <body>
        {/* FIRST child, before any other script: install the Trusted Types `default` policy so it
            governs every DOM-XSS sink for the rest of the page's life (phase 49A §2.3). */}
        <TrustedTypesBootstrap nonce={nonce} />
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: IMAGE_ERROR_CAPTURE_SCRIPT }}
        />
        {children}
      </body>
    </html>
  );
}
