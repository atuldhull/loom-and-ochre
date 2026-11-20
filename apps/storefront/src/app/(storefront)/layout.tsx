import { settingsRepository } from '@repo/db/repositories/settings';
import { Footer, Header, SkipLink } from '@repo/ui';
import type { ReactNode } from 'react';

/**
 * The storefront shell.
 *
 * The skip link is the first focusable element in the DOM (A11Y-15). `<main>` carries
 * `tabIndex={-1}` so that Enter on the skip link **moves focus**, not merely the scroll position —
 * a skip link that scrolls without moving focus has done nothing for the person who needed it.
 *
 * Everything here is a server component except `Header`, which owns the FR-DS-036 scroll behaviour
 * and, through it, the nav panel and the menu sheet.
 */
export default async function StorefrontLayout({ children }: { children: ReactNode }) {
  // 34g / NN-07: the wordmark's name is a `Setting`, read live here, not the deleted env var.
  const [brandName, contact] = await Promise.all([
    settingsRepository.brandName(),
    settingsRepository.getContactSettings(),
  ]);
  return (
    <>
      <SkipLink />
      <Header brandName={brandName} logoSrc="/brand/logo-mark.png" />
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <Footer brandName={brandName} studioEmail={contact.studioEmail} />
    </>
  );
}
