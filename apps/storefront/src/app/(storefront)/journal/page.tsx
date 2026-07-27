import {
  buildJournalIndexJsonLd,
  formatJournalDate,
  formatReadingTime,
  paginatePublishedJournalPosts,
  selectPublishedJournalPosts,
  serializeJsonLd,
  type JournalPost,
  type Media,
} from '@repo/core';
import { homeRepository } from '@repo/db/repositories/home';
import { settingsRepository } from '@repo/db/repositories/settings';
import { Breadcrumbs, Container, ImageFrame, JournalCard, type JournalCardMedia } from '@repo/ui';
import type { Metadata } from 'next';

import { env } from '../../../env';
import { homeImageSlice } from '../../../lib/home/media';
import { loadJournalPosts } from '../../../lib/journal/content';
import { buildRouteMetadata } from '../_seo/metadata';
import { JournalPagination } from './_components/journal-pagination';

/**
 * `/journal` — the Journal index (phase 14a; PRD §5.1.17 PAGE-018, FR-JRNL-001, template
 * `journal-index`).
 *
 * READ-ONLY: no database write, no migration, no server action. The words come from the phase-12
 * `ContentPort` + last-good cache (`loadJournalPosts`, tag `journal`); the hero BYTES come from the
 * Postgres `Media` a post's `heroMediaId` references — never a price, count or availability from
 * Sanity (DM-10). No prices on this route, so ISR is safe (§2); the post route (14c) is a different
 * story. `/journal/[slug]` does not exist yet (14b) — the links are honest `<a href>`s that 404 in
 * dev until 14b lands (§1).
 *
 * Degradation (§2, canon §13.9): Sanity down + warm last-good ⇒ the cached index renders, no error
 * copy. Sanity down + COLD cache (the launch-morning case) ⇒ the minimal honest page with real
 * routes forward (`/shop`, `/studio`) — never a 500.
 *
 * Topic chips (§5.1.17 section 3) are OUT of scope — the phase-12A `JOURNAL_POST` schema has no
 * `topic` field and this phase forbids a schema change — so `?topic=` is not handled and no chip
 * row renders (flagged for the Lead PM). `NewsletterBlock` (section 6) is phase 41 — the slot is
 * left empty, no placeholder.
 */

const LEAD_IMAGE_SIZES = '(min-width: 1280px) 1200px, 100vw';
const CARD_IMAGE_SIZES = '(min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw';

/** The honest launch-state line (§2, AC 3) — shown when fewer than three posts are published. */
const COMING_LINE =
  "This is where I'll write about what's on the loom. The first few posts are coming.";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Parse `?page=n` to a positive integer; anything odd (absent, non-numeric, < 1) is page 1. */
function parsePageParam(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return 1;
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) || parsed < 1 ? 1 : parsed;
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<Metadata> {
  const requestedPage = parsePageParam((await searchParams).page);
  const result = await loadJournalPosts();
  const published = selectPublishedJournalPosts(result.data ?? [], new Date());
  const { page } = paginatePublishedJournalPosts(published, requestedPage);
  // §2 / AC 2 (CN-4/PG-2): every `?page=n` is SELF-canonical and indexable; page 1 is the bare
  // `/journal`. The classifier decides that — this route only says which page it settled on.
  const settled = new URLSearchParams(page > 1 ? { page: String(page) } : {});
  return buildRouteMetadata('/journal', settled, {
    // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
    title: `Studio journal · ${await settingsRepository.brandName()}`,
    description: "Notes from the bench — dye lots, mistakes, and what's on the loom.",
  });
}

/** Resolve the Postgres `Media` rows for a set of hero ids — never 500s the page on a DB failure. */
async function resolveHeroMedia(ids: readonly string[]): Promise<Map<string, Media>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  try {
    const rows = await homeRepository.getMediaByIds(unique);
    return new Map(rows.map((media) => [media.id, media] as const));
  } catch {
    // A Media read failure degrades to the sunken placeholder frame (UX-008), never a 500 —
    // the index is words-first and must render even when the DAM lookup is unavailable.
    return new Map();
  }
}

/**
 * The resolved hero image, or `null` when it could not be resolved (the frame IS the placeholder,
 * UX-008). `sizes` differs by role: the lead is full-width, the cards are a 3-up column.
 */
function heroImage(
  post: JournalPost,
  mediaById: Map<string, Media>,
  sizes: string,
): JournalCardMedia | null {
  const media = post.heroMediaId === null ? undefined : mediaById.get(post.heroMediaId);
  if (media === undefined) return null;
  return homeImageSlice(media, sizes, post.heroAltText);
}

/**
 * The minimal honest fallback (§2, AC 7): Sanity down AND nothing in the last-good cache. HTTP 200,
 * the shell (header/footer) from the storefront layout, one honest line and real routes forward —
 * never a 500, never a blank page.
 */
function MinimalFallback() {
  return (
    <Container width="prose" className="py-16">
      <h1 className="font-display text-display-l text-ink-primary">Studio journal</h1>
      <p className="mt-6 text-body-l text-ink-secondary">
        The journal is briefly unavailable while I update it. Everything in the shop still works.
      </p>
      <p className="mt-4 text-body-m">
        <a className="ui-link ui-link--inline" href="/shop">
          Browse the shop
        </a>{' '}
        or{' '}
        <a className="ui-link ui-link--inline" href="/studio">
          read about the studio
        </a>
        .
      </p>
    </Container>
  );
}

/** Section 1 — the title block (§2): the H1 and the standing dek. */
function IndexHead() {
  // A plain <div>, not a second <header>: the site banner is the layout's one <header>.
  return (
    <div className="ui-journal-index__head">
      <Breadcrumbs
        items={[
          { label: 'Home', href: '/' },
          { label: 'Studio journal', href: null },
        ]}
      />
      <h1 className="font-display text-display-l text-ink-primary">Studio journal</h1>
      <p className="text-body-l text-ink-secondary">
        Notes from the bench — dye lots, mistakes, and what&apos;s on the loom.
      </p>
    </div>
  );
}

/** Section 2 — the lead post at editorial scale (§2): the LCP, never one of twelve tiny cards. */
function LeadPost({ post, image }: { post: JournalPost; image: JournalCardMedia | null }) {
  const date = formatJournalDate(post.publishedAt);
  const readingTime = formatReadingTime(post.bodyPortableText);
  return (
    <article className="ui-journal-lead">
      <a className="ui-journal-lead__link focus-on-image" href={`/journal/${post.slug}`}>
        {/* Phase 15e: the ONE image component — the motif is the placeholder when the post has
            no resolvable hero, and the frame holds the box either way. */}
        <ImageFrame
          source={image}
          seed={post.slug}
          frameClassName="ui-journal-lead__frame"
          imageClassName="ui-journal-lead__image"
          // The lead is the LCP (§2): eager, high priority, NEVER lazy.
          loading="eager"
          fetchPriority="high"
          decoding="async"
        />
        <div className="ui-journal-lead__meta">
          <p className="ui-journal-lead__dateline text-micro text-ink-muted">
            {date !== null && <time dateTime={date.machine}>{date.label}</time>}
            {date !== null && <span aria-hidden="true"> · </span>}
            <span>{readingTime}</span>
          </p>
          <h2 className="ui-journal-lead__title font-display text-display-l text-ink-primary">
            {post.title}
          </h2>
          {post.dek !== null && post.dek.trim() !== '' && (
            <p className="ui-journal-lead__dek text-body-l text-ink-secondary">{post.dek}</p>
          )}
          <span className="ui-link ui-link--standalone text-label">Read the post</span>
        </div>
      </a>
    </article>
  );
}

export default async function JournalIndexPage({ searchParams }: { searchParams: SearchParams }) {
  const requestedPage = parsePageParam((await searchParams).page);
  const result = await loadJournalPosts();

  // §2 / AC 7: degraded AND no data (cold cache + Sanity down) → the minimal honest page, HTTP 200.
  if (result.data === null) return <MinimalFallback />;

  const published = selectPublishedJournalPosts(result.data, new Date());
  const { posts, page, pageCount, total } = paginatePublishedJournalPosts(published, requestedPage);

  // The lead is the newest post on page 1 only; on later pages every post renders as a card.
  const isFirstPage = page === 1;
  const lead = isFirstPage ? (posts[0] ?? null) : null;
  const cards = isFirstPage ? posts.slice(1) : posts;

  const mediaById = await resolveHeroMedia([
    ...(lead?.heroMediaId !== undefined && lead?.heroMediaId !== null ? [lead.heroMediaId] : []),
    ...cards.map((post) => post.heroMediaId).filter((id): id is string => id !== null),
  ]);

  // §2 / AC 6: ONE ld+json, one @graph — Blog + ItemList + BreadcrumbList — server-rendered into
  // the initial HTML. Phase 49's CSP adds the nonce to this tag (SD-A/SD-C); there is no nonce
  // seam in the tree yet, so — like every other route's ld+json today — it renders without one.
  const jsonLd = serializeJsonLd(
    buildJournalIndexJsonLd({
      brandName: await settingsRepository.brandName(),
      siteUrl: env.NEXT_PUBLIC_SITE_URL,
      title: 'Studio journal',
      description: "Notes from the bench — dye lots, mistakes, and what's on the loom.",
      posts: posts
        .filter((post): post is JournalPost & { publishedAt: string } => post.publishedAt !== null)
        .map((post) => ({ slug: post.slug, title: post.title, publishedAt: post.publishedAt })),
    }),
  );

  // §2 / AC 3: fewer than three published posts is the launch state — render what exists at full
  // editorial scale, plus the honest line. Never a skeleton, never a filler post.
  const showComingLine = total < 3;

  return (
    <Container width="content" className="ui-journal-index">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      <IndexHead />

      {lead !== null && (
        <LeadPost post={lead} image={heroImage(lead, mediaById, LEAD_IMAGE_SIZES)} />
      )}

      {showComingLine && (
        <p className="ui-journal-index__coming text-body-l text-ink-secondary">{COMING_LINE}</p>
      )}

      {cards.length > 0 && (
        <ul className="ui-journal-index__grid">
          {cards.map((post, index) => {
            const date = formatJournalDate(post.publishedAt);
            return (
              <li key={post.slug}>
                <JournalCard
                  id={post.slug}
                  href={`/journal/${post.slug}`}
                  title={post.title}
                  dek={post.dek}
                  dateLabel={date?.label ?? null}
                  dateTime={date?.machine ?? null}
                  image={heroImage(post, mediaById, CARD_IMAGE_SIZES)}
                  // On a later page there is no oversized lead, so the first card is the LCP.
                  eager={!isFirstPage && index === 0}
                />
              </li>
            );
          })}
        </ul>
      )}

      {pageCount > 1 && (
        <div className="ui-journal-index__pagination">
          <JournalPagination page={page} pageCount={pageCount} />
        </div>
      )}
    </Container>
  );
}
