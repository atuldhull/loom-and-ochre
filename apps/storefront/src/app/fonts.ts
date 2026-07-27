import localFont from 'next/font/local';

/**
 * The two families — canon §9.2. **Self-hosted, from our own origin.**
 *
 * No Google Fonts, no font CDN, no `<link>` to a third party. A font request to a third party puts
 * that party in the payment path's script inventory (PCI 6.4.3) and leaks an IP address before
 * consent (DPDP / ePrivacy, NN-09). It is not a style preference (NFR-DS-002).
 *
 * The WOFF2 files are built by `scripts/build-fonts.mjs` from the upstream OFL variable faces:
 * subset, `wght` axis only, `opsz`/`SOFT`/`WONK` pinned and dropped, no italic (FR-DS-012).
 * Measured: 94,664 bytes across 2 files, against a 100 KB / 4-file budget.
 *
 * `adjustFontFallback: false` does NOT mean "no adjusted fallback". It means Next must not
 * generate its own anonymous one, because we ship a better, PRD-named one: `"Fraunces Fallback"`
 * and `"Inter Fallback"` are real, size-adjusted `@font-face`s in `tokens.css`, and they are the
 * second entry of the verbatim FR-DS-010 stacks below. That is what buys the zero-CLS swap
 * (NFR-DS-004).
 */

export const fraunces = localFont({
  src: '../../public/fonts/fraunces-latin-wght-normal.woff2',
  weight: '300 600',
  style: 'normal',
  display: 'swap',
  variable: '--font-fraunces',
  preload: true,
  adjustFontFallback: false,
  fallback: ['Fraunces Fallback', 'Georgia', 'Noto Serif', 'serif'],
});

export const inter = localFont({
  src: '../../public/fonts/inter-latin-wght-normal.woff2',
  weight: '400 600',
  style: 'normal',
  display: 'swap',
  variable: '--font-inter',
  preload: true,
  adjustFontFallback: false,
  fallback: [
    'Inter Fallback',
    'system-ui',
    '-apple-system',
    'Segoe UI',
    'Roboto',
    'Noto Sans',
    'sans-serif',
  ],
});
