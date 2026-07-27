import { sanityContentPort } from '@repo/adapter-sanity/content-port';
import type { HomeModuleView, JournalPost, Media } from '@repo/core';
import { formatJournalDate, JOURNAL_TEASER_COUNT, selectJournalTeaser } from '@repo/core';
import { homeRepository } from '@repo/db/repositories/home';
import { Container, JournalCard, type JournalCardMedia } from '@repo/ui';

import { reportHomeModuleFailure } from '../../../../lib/observability';
import { homeImageSlice } from '../../../../lib/home/media';

/**
 * The JOURNAL_TEASER module (phase 13c §2.3; PRD §5.1.1 module 9, FR-HOME-004).
 *
 * The three NEWEST published posts (§1.2 — the adjudicated conflict: §5.1.1's "two, one pinned"
 * is unbuildable because the phase-12A schema has no pinned flag and one may not be added, so
 * `FR-HOME-004`'s three-newest rule governs; flagged for the Lead PM). The read goes through the
 * phase-12 `ContentPort` + last-good cache (`listJournalPosts` never throws): Sanity down + warm
 * cache ⇒ the posts still render; Sanity down + cold cache ⇒ `data: null` ⇒ ZERO posts ⇒ the
 * module is ABSENT from the DOM (AC 1 / §2.1). No price, count or availability comes from Sanity
 * (DM-10) — the hero bytes come from the Postgres `Media` the post's `heroMediaId` references.
 *
 * Zero published posts ⇒ this returns `null` and renders NOTHING — no heading, no empty grid, no
 * "coming soon" (AC 1). The link `Read the journal` → `/journal` is inert (phase 14's route).
 * A server component (§4); a Postgres failure resolving the hero media omits the module (§2.4).
 */
const JOURNAL_IMAGE_SIZES = '(min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw';

export async function JournalTeaserModule({ module }: { readonly module: HomeModuleView }) {
  let posts: JournalPost[] = [];
  let mediaById = new Map<string, Media>();
  try {
    const result = await sanityContentPort.listJournalPosts();
    posts = selectJournalTeaser(result.data ?? [], new Date(), JOURNAL_TEASER_COUNT);
    if (posts.length === 0) return null; // absent from the DOM — the whole point of AC 1.

    const heroIds = posts.map((post) => post.heroMediaId).filter((id): id is string => id !== null);
    if (heroIds.length > 0) {
      const rows = await homeRepository.getMediaByIds(heroIds);
      mediaById = new Map(rows.map((media) => [media.id, media] as const));
    }
  } catch (error) {
    reportHomeModuleFailure('JOURNAL_TEASER', error);
    return null;
  }

  return (
    <section
      className="ui-home-module ui-home-section"
      data-reveal=""
      data-home-module="JOURNAL_TEASER"
      aria-labelledby="home-journal-heading"
    >
      <Container width="content" className="flex flex-col gap-8">
        <div className="ui-home-section__head">
          <h2 id="home-journal-heading" className="font-display text-heading-l text-ink-primary">
            {module.headline ?? 'From the journal'}
          </h2>
          {/* /journal is phase 14's — an inert link today. */}
          <a className="ui-link ui-link--standalone text-label" href="/journal">
            Read the journal
          </a>
        </div>
        <ul className="ui-home-journal">
          {posts.map((post, index) => {
            const media = post.heroMediaId === null ? undefined : mediaById.get(post.heroMediaId);
            const image: JournalCardMedia | null =
              media === undefined
                ? null
                : homeImageSlice(media, JOURNAL_IMAGE_SIZES, post.heroAltText);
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
                  image={image}
                  eager={index === 0}
                />
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}
