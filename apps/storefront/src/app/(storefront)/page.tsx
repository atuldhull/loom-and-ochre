import { settingsRepository } from '@repo/db/repositories/settings';
import type { HomeModuleView } from '@repo/core';
import type { Metadata } from 'next';

import { env } from '../../env';
import { HomeModules } from './_home/module-renderer';
import { HomeRevealController } from './_home/reveal';
import { loadHomeModules } from '../../lib/home/content';
import { buildHomeJsonLdScript } from '../../lib/home-jsonld';
import { buildRouteMetadata } from './_seo/metadata';

/**
 * `/` — the homepage (phase 13b; PRD §5.1.1 PAGE-001, AMENDMENT-02 paintings-first).
 *
 * The caching shape is EXACTLY the mechanism phases 12/13a use (§2.2: no third mechanism, no
 * global PPR flag): the route is `force-dynamic`, the ONE Sanity read is tag-cached under `home`
 * (12C's webhook tag) in `lib/home/content`, and every price/availability is a LIVE per-request
 * Postgres read inside the module bodies — so selling a Piece and reloading `/` flips its card to
 * `Sold` with no revalidate (AC-HOME-03), and the JS-off / crawler baseline is honoured (the grid
 * renders blocking, never behind a skeleton a JS-off visitor is left holding — the 07d/13a rule).
 *
 * At runtime the Sanity order wins: `loadHomeModules` returns the ordered, validated, DM-10-clean
 * stack, and a Sanity outage degrades to last-good or to nothing editorial — `/` still returns
 * 200 (§2.2, §2.3). `<main>` is the group layout's, not this page's.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  // 34g / NN-07: the shop name is a `Setting` read live here, never the deleted env var. `brandName()`
  // never returns empty, so the `<title>` is never blank even if the row is somehow absent.
  const brand = await settingsRepository.brandName();
  // Phase 15a §2.2: the canonical and the robots directive come from the ONE classifier.
  return buildRouteMetadata('/', undefined, {
    // D3: the brand name comes from config, never a literal. AMENDMENT-02 (paintings-first): the
    // catalogue is folk-art paintings, so the title names the three traditions — not the phase
    // file's stale "wool and crochet" wording (the amendment wins; flagged for the Lead PM).
    title: `${brand} — one-of-a-kind Madhubani, Gond and Pichwai paintings from one Indian studio`,
    description:
      'Handmade folk-art paintings from a single Indian studio — Madhubani, Gond and Pichwai. ' +
      'Most are one of a kind: each with its own story, its true dimensions and a certificate of authenticity.',
  });
}

/**
 * When the CMS (Sanity) returns no module stack — it is unconfigured or degraded — the homepage
 * would otherwise render as a bare header and footer with an empty middle. This fallback builds a
 * stack from the catalogue in Postgres instead: a text hero drawn from the shop's own settings, the
 * featured collection, and the newest arrivals. Every module here reads the database directly, so it
 * shows real pieces with no CMS. The instant Sanity returns modules, they take over and this is
 * never used.
 */
async function catalogueHomeModules(): Promise<HomeModuleView[]> {
  const [brand, tagline] = await Promise.all([
    settingsRepository.brandName(),
    settingsRepository.brandTagline(),
  ]);
  return [
    { type: 'HERO', position: 0, isHidden: false, headline: brand, body: tagline ?? undefined },
    { type: 'FEATURED_COLLECTION', position: 1, isHidden: false },
    { type: 'NEW_ARRIVALS', position: 2, isHidden: false, headline: 'New arrivals' },
  ];
}

export default async function HomePage() {
  const cmsModules = await loadHomeModules();
  const modules = cmsModules.length > 0 ? cmsModules : await catalogueHomeModules();
  const jsonLd = buildHomeJsonLdScript({
    siteUrl: env.NEXT_PUBLIC_SITE_URL,
    brandName: await settingsRepository.brandName(),
  });

  return (
    <>
      {/* Organization + WebSite only — no ItemList / AggregateRating / SearchAction on Home. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <HomeModules modules={modules} />
      {/* The one client component on `/`: it arms below-the-fold modules for the reveal and
          renders nothing. JS off / reduced motion / Save-Data ⇒ it never runs and every module
          is visible (UX-001, AC-HOME-07). */}
      <HomeRevealController />
    </>
  );
}
