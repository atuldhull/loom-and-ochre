import type { HomeModuleView } from '@repo/core';
import { Fragment, type ReactNode } from 'react';

import { CategoryTilesModule } from './modules/category-tiles';
import { FeaturedCollectionModule } from './modules/featured-collection';
import { HeroModule } from './modules/hero';
import { TopPicksModule } from './modules/top-picks';
import { JournalTeaserModule } from './modules/journal-teaser';
import { MakerModule } from './modules/maker';
import { NewArrivalsModule } from './modules/new-arrivals';
import { ProcessModule } from './modules/process';
import { SpotlightModule } from './modules/spotlight';

/**
 * The homepage module renderer (phase 13b §2.2). Switches on the module `type` to one component
 * per module. The switch is EXHAUSTIVE over `HomeModuleType`: the `default` branch assigns
 * `module.type` to a `never`, so adding a twelfth type — or deleting a case — fails
 * `tsc --noEmit` until it is handled (AC 8). A module that returns `null` renders NOTHING at
 * all — no heading, no empty shell, no "coming soon" (AC 8).
 *
 * 13b built four bodies (HERO, FEATURED_COLLECTION, NEW_ARRIVALS, ONE_OF_A_KIND_SPOTLIGHT); 13c
 * added the four editorial ones (MAKER, PROCESS, CATEGORY_TILES, JOURNAL_TEASER). Only
 * TESTIMONIALS / INSTAGRAM / NEWSLETTER remain `null`, each naming its later phase — never a
 * placeholder, never a heading, never a "coming soon".
 */
function renderModuleBody(module: HomeModuleView): ReactNode {
  switch (module.type) {
    case 'HERO':
      // "Top picks" rides directly under the hero (the slideshow brought over from the first site).
      return (
        <>
          <HeroModule module={module} />
          <TopPicksModule />
        </>
      );
    case 'FEATURED_COLLECTION':
      return <FeaturedCollectionModule />;
    case 'NEW_ARRIVALS':
      return <NewArrivalsModule module={module} />;
    case 'ONE_OF_A_KIND_SPOTLIGHT':
      return <SpotlightModule module={module} />;
    case 'MAKER':
      return <MakerModule module={module} />;
    case 'PROCESS':
      return <ProcessModule module={module} />;
    case 'CATEGORY_TILES':
      return <CategoryTilesModule module={module} />;
    case 'JOURNAL_TEASER':
      return <JournalTeaserModule module={module} />;
    case 'TESTIMONIALS':
      return null; // reviews — phase 42
    case 'INSTAGRAM':
      return null; // the Instagram mirror job
    case 'NEWSLETTER':
      return null; // phase 41
    default: {
      // Exhaustiveness guard (AC 8): a new HomeModuleType must not compile until handled here.
      const exhaustive: never = module.type;
      return exhaustive;
    }
  }
}

/**
 * Render the ordered stack. Each module owns its own root `<section>` (which carries
 * `ui-home-module` + `data-reveal` for the scroll-reveal enhancement, UX-001), so a module that
 * omits itself — a statically-`null` branch, or an async module that resolves to `null` (no
 * featured Collection, < 2 new arrivals, no one-of-one) — leaves NO wrapper and NO DOM at all
 * (AC 5 / AC 8): there is no empty shell to find.
 */
export function HomeModules({ modules }: { readonly modules: readonly HomeModuleView[] }) {
  return (
    <>
      {modules.map((module) => (
        <Fragment key={module.type}>{renderModuleBody(module)}</Fragment>
      ))}
    </>
  );
}
