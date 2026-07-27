import { sanityContentPort } from '@repo/adapter-sanity/content-port';
import type {
  CollectionEditorial,
  CollectionSortKey,
  ContentResult,
  ProductCardView,
} from '@repo/core';
import {
  clampIntroWords,
  COLLECTION_CLOSED_LINE,
  CRAWLABLE_NOINDEX,
  collectionDefaultSort,
  collectionMadeBetweenLine,
  collectionMetaStrip,
  collectionNewestBy,
  collectionOpensLine,
  CollectionMembersUnavailableError,
  parseCollectionSortKey,
  robotsToString,
  SOLD_ARCHIVE_COLLECTION_SLUG,
} from '@repo/core';
import { collectionsRepository } from '@repo/db/repositories/collections';
import { settingsRepository } from '@repo/db/repositories/settings';
import {
  Breadcrumbs,
  CATEGORY_TREE,
  categoryHref,
  CommissionCTA,
  contactHref,
  Container,
  type Crumb,
  ErrorState,
  ProductCard,
  ProductGrid,
  SortControl,
} from '@repo/ui';
import type { Metadata } from 'next';
import { unstable_cache } from 'next/cache';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { env } from '../../../../env';
import { cardHoverSrc, cardMedia } from '../../../../lib/card-media';
import { buildRouteMetadata, toSearchParams } from '../../_seo/metadata';
import { CollectionHero } from './_components/collection-hero';
import { CollectionJsonLd } from './_components/collection-json-ld';

/**
 * `/collections/[slug]` — the collection detail page (phase 13a §2.3; PRD §5.1.6, PAGE-006,
 * AMENDMENT-02 catalogue).
 *
 * The caching shape is EXACTLY the mechanism phase 12 already uses (§2.3's own instruction:
 * no third mechanism, no global flag flip): the route is `force-dynamic`; the ONE Sanity read
 * (the editorial words) sits in `unstable_cache` tagged `collection:{collectionId}` — the
 * exact tag 12C's webhook revalidates — with a 300 s window and the 12D `DegradedRead`
 * pattern so a degraded result never poisons the cache; every price, count and availability
 * is a live per-request Postgres read (DM-10) and is never baked into anything cached. The
 * grid renders BLOCKING, not behind a streamed `<Suspense>` — the 07d zero-JS baseline: a
 * JS-off visitor must never be left holding skeletons. Flagged in the 13a report.
 */

export const dynamic = 'force-dynamic';

const CURRENCY = env.NEXT_PUBLIC_DEFAULT_CURRENCY;

/** §6.5.1's Collection sort labels: `Curated` leads and is the default; no `Featured` here. */
const COLLECTION_SORT_OPTIONS: readonly (readonly [CollectionSortKey, string])[] = [
  ['curated', 'Curated'],
  ['newest', 'Newest first'],
  ['price-asc', 'Price: low to high'],
  ['price-desc', 'Price: high to low'],
  ['availability', 'Availability'],
];

/** One detail read per request — deduped between `generateMetadata` and the page body. */
const loadDetail = cache((slug: string) => collectionsRepository.getCollectionBySlug(slug));

/** One counts read per request (metadata needs the empty/404 decision too, §2.6). */
const loadCounts = cache((collectionId: string) =>
  collectionsRepository.getCollectionCounts(collectionId, CURRENCY),
);

/**
 * The 12D `DegradedRead` marker, verbatim posture: a degraded editorial must NEVER enter the
 * 300 s cache — caching `{ degraded: true }` would poison the words for 5 minutes AFTER the
 * CMS recovered. Throwing keeps the cache empty; the caller serves the carried result.
 */
class DegradedRead extends Error {
  constructor(readonly result: ContentResult<CollectionEditorial>) {
    super('degraded content read — not cached');
    this.name = 'DegradedRead';
  }
}

/**
 * The ONE Sanity read on this page, keyed by OUR collectionId (FR-CMS-004), tag-cached under
 * `collection:{collectionId}` — the exact string 12C's webhook emits on a COLLECTION_EDITORIAL
 * publish (read `app/api/webhooks/sanity/route.ts` and left alone). ISR window 300 s (§2.3).
 * Every failure path inside the port already degrades to last-good or null (12B) — this
 * never throws into the render.
 */
const loadEditorial = cache(
  async (collectionId: string): Promise<ContentResult<CollectionEditorial>> => {
    const readLive = () => sanityContentPort.getCollectionEditorial(collectionId);
    try {
      const cached = await unstable_cache(
        async () => {
          const result = await readLive();
          if (result.degraded) throw new DegradedRead(result);
          return result;
        },
        ['collection-editorial', collectionId],
        { tags: [`collection:${collectionId}`], revalidate: 300 },
      )();
      return cached.degraded ? readLive() : cached;
    } catch (error) {
      return error instanceof DegradedRead ? error.result : readLive();
    }
  },
);

type Params = Promise<{ slug: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The pre-open state applies before `startsAt` — and to an EMPTY Collection with any date. */
function isPreOpen(input: {
  readonly startsAt: Date | null;
  readonly memberCount: number;
  readonly now: Date;
}): boolean {
  if (input.startsAt === null) return false;
  return input.now < input.startsAt || input.memberCount === 0;
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}): Promise<Metadata> {
  const { slug } = await params;
  const detail = await loadDetail(slug);
  if (detail === null) return {};
  const { collection } = detail;
  const counts = await loadCounts(collection.id);
  if (counts.memberCount === 0 && collection.startsAt === null) return {};

  const sortPresent = firstValue((await searchParams).sort) !== undefined;
  const preOpen = isPreOpen({
    startsAt: collection.startsAt,
    memberCount: counts.memberCount,
    now: new Date(),
  });

  // Phase 15a §2.2: the canonical and the baseline directives come from the ONE classifier —
  // which already answers `?sort=` (noindex, clean canonical) and the-sold-archive (SD-7, by
  // slug, not by column). Two things it cannot know, because they are entity state and
  // `RouteState` is deliberately almost empty: a PRE-OPEN Collection, and the Collection's own
  // `robots` COLUMN. Both may only make the answer MORE restrictive, never less — a column can
  // withhold a page from the index, but it can never put an unindexable one back in.
  const base = buildRouteMetadata(`/collections/${slug}`, toSearchParams(await searchParams), {
    // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var). The
    // em dash is §2.3's own shape.
    title: `${collection.seoTitle ?? collection.title} — ${await settingsRepository.brandName()}`,
    description: collection.seoDescription ?? undefined,
  });
  const robots =
    preOpen || sortPresent
      ? robotsToString(CRAWLABLE_NOINDEX)
      : collection.robots === 'index, follow'
        ? base.robots
        : collection.robots;

  return { ...base, robots };
}

export default async function CollectionPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { slug } = await params;
  const detail = await loadDetail(slug);
  if (detail === null) notFound();

  const { collection, heroMedia } = detail;
  const counts = await loadCounts(collection.id);
  const now = new Date();

  // §2.6 / §6.6.2: an empty Collection with NO startsAt is an owner mistake, not a page —
  // a real 404 (the adjudicated side of AC-COL-05; flagged for the Lead PM).
  if (counts.memberCount === 0 && collection.startsAt === null) notFound();

  const rawSort = firstValue((await searchParams).sort);
  const defaultSort = collectionDefaultSort(slug);
  const sort = parseCollectionSortKey(rawSort) ?? defaultSort;

  // Words from Sanity, through the port, through the last-good cache — degraded ⇒ the intro
  // is silently omitted and commerce is untouched (FR-CMS-006, §13.9).
  const editorial = await loadEditorial(collection.id);
  let intro: string | null = null;
  if (editorial.data !== null && editorial.data.intro !== null) {
    const clamped = clampIntroWords(editorial.data.intro);
    intro = clamped.text === '' ? null : clamped.text;
    if (clamped.clamped) {
      // Render defensively at 60 words and say so (the Sentry seam is phase 49).
      console.error(
        `collections: the Sanity intro for ${collection.id} exceeds 60 words — truncated (§2.2).`,
      );
    }
  }

  const crumbs: readonly Crumb[] = [
    { label: 'Home', href: '/' },
    // `/collections` (the index) does not exist yet — a plain text node, not a link (§2.3).
    { label: 'Collections', href: null },
    { label: collection.title, href: null },
  ];

  const preOpen = isPreOpen({
    startsAt: collection.startsAt,
    memberCount: counts.memberCount,
    now,
  });
  const closed =
    !preOpen && collection.endsAt !== null && now.getTime() >= collection.endsAt.getTime();

  // ONE dated line, once (§2.3/AC 10): pre-open owns the "Opens …" sentence; an open or
  // closed Collection with both dates gets "Made between … ." — words, IST, never a
  // countdown, never a timer, never "hurry" (NN-01/NN-02).
  const datedLine = preOpen
    ? collection.startsAt === null
      ? null
      : collectionOpensLine(collection.startsAt, now)
    : collection.startsAt !== null && collection.endsAt !== null
      ? collectionMadeBetweenLine(collection.startsAt, collection.endsAt)
      : null;

  const heroWords = (
    <Container width="content" className="ui-collection-hero__words pb-8">
      <Breadcrumbs items={crumbs} />
      <h1 className="font-display text-display-xl text-ink-primary">{collection.title}</h1>
      {intro !== null && <p className="max-w-prose text-body-l text-ink-secondary">{intro}</p>}
      {datedLine !== null && <p className="text-body-m text-ink-secondary">{datedLine}</p>}
      {closed && <p className="text-body-m text-ink-secondary">{COLLECTION_CLOSED_LINE}</p>}
    </Container>
  );

  // ── The pre-open state (§2.4, §6.6.2): hero + words + the date + the waitlist link. ──────
  if (preOpen) {
    return (
      <div>
        <CollectionJsonLd crumbs={crumbs} currentPath={`/collections/${slug}`} cards={[]} />
        {heroMedia !== null && <CollectionHero media={heroMedia} />}
        {heroWords}
        <Container width="content" className="pb-16">
          <p className="text-body-l text-ink-primary">This collection isn&apos;t open yet.</p>
          {/* M1 is enquiry-only (D1): the waitlist (phase 41) does not exist, so "tell me when it
              opens" reaches a human on the contact page instead of a dead `/waitlist` route. */}
          <p className="mt-4">
            <a className="ui-link ui-link--standalone text-label" href={contactHref(null)}>
              Tell me when it opens
            </a>
          </p>
        </Container>
      </div>
    );
  }

  // ── The member grid — a live Postgres read; a failure is a named error, an in-grid region
  //    and a real "Try again" link, with the editorial band left standing (§2.6). ───────────
  let members: readonly ProductCardView[] | null = null;
  try {
    members = await collectionsRepository.listCollectionMembers(collection.id, {
      sort,
      currency: CURRENCY,
      newestBy: collectionNewestBy(slug),
    });
  } catch (error) {
    if (!(error instanceof CollectionMembersUnavailableError)) throw error;
    console.error(error.message, error.cause);
  }

  const isSoldArchive = slug === SOLD_ARCHIVE_COLLECTION_SLUG;
  const retryHref =
    sort === defaultSort ? `/collections/${slug}` : `/collections/${slug}?sort=${sort}`;

  // The related-Categories row (§2.3, the buildable half of §5.1.6 §7): slugs from Postgres,
  // names and hrefs from ui/shell's frozen CATEGORY_TREE — never a retyped tree. The two
  // tagged JournalCards are NOT buildable (no Collection tag on JOURNAL_POST — §1.2 #2).
  const memberL1Slugs = new Set(
    members === null ? [] : await collectionsRepository.listMemberL1CategorySlugs(collection.id),
  );
  const relatedCategories = CATEGORY_TREE.filter((l1) => memberL1Slugs.has(l1.slug));

  return (
    <div>
      <CollectionJsonLd
        crumbs={crumbs}
        currentPath={`/collections/${slug}`}
        cards={members ?? []}
      />
      {heroMedia !== null && <CollectionHero media={heroMedia} />}
      {heroWords}
      <Container width="content" className="flex flex-col gap-6 pb-16">
        {/* §2.3 meta strip: all Postgres numbers, all true (NN-02) — computed once, above. */}
        <p className="ui-collection-meta text-body-s">{collectionMetaStrip(counts)}</p>

        {/* Sort is the whole control bar — no facet rail on a curated set (§2.3). */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <SortControl
            basePath={`/collections/${slug}`}
            current={sort}
            options={COLLECTION_SORT_OPTIONS}
            visibleBelowLg
          />
        </div>

        {members === null ? (
          <ErrorState
            message="I couldn't load the pieces in this collection just now. The rest of the shop is still up."
            retryHref={retryHref}
          />
        ) : (
          <ProductGrid variant="paintings">
            {members.map((view, index) => (
              <li key={view.id}>
                <ProductCard
                  view={view}
                  primary={cardMedia(view.primaryImage)}
                  hoverSrc={cardHoverSrc(view.hoverImage)}
                  index={index}
                />
              </li>
            ))}
          </ProductGrid>
        )}

        {relatedCategories.length > 0 && (
          <nav aria-label="Categories in this collection" className="flex flex-wrap gap-4 pt-4">
            {relatedCategories.map((l1) => (
              <a
                key={l1.slug}
                className="ui-link ui-link--quiet text-body-s"
                href={categoryHref(l1)}
              >
                {l1.label}
              </a>
            ))}
          </nav>
        )}

        <CommissionCTA
          prompt={isSoldArchive ? null : 'Want something in this palette that isn’t here?'}
          label="Enquire about a commission"
          href={contactHref(null)}
        />
      </Container>
    </div>
  );
}
