import type { JournalPost } from './types';

/**
 * core/content/journal-teaser — the pure selection and date rules behind the homepage
 * JOURNAL_TEASER module (phase 13c §2.1, FR-HOME-004).
 *
 * Framework-free and PURE: no fetch, no clock read (the caller injects `now`), no React. The
 * one adjudicated PRD conflict lives here in code, not prose (§1.2): PRD §5.1.1 module 9 asks
 * for "two posts, latest + one pinned", but the phase-12A `JOURNAL_POST` schema has no pinned
 * flag and one may not be added — so this selects the THREE newest published posts, per
 * `FR-HOME-004`. Flagged for the Lead PM in the phase report.
 *
 * "Published" is the same rule the rest of the site uses: `publishedAt` is set AND is not in the
 * future relative to the injected `now`. A draft (no date) and a scheduled-but-not-yet post are
 * both excluded — the teaser never leaks an unpublished story.
 */

/** How many posts the homepage teaser shows (FR-HOME-004: the three newest published). */
export const JOURNAL_TEASER_COUNT = 3;

/** Milliseconds since the epoch for a post's `publishedAt`, or `null` when it is absent/unparseable. */
function publishedAtMillis(post: JournalPost): number | null {
  if (post.publishedAt === null) return null;
  const millis = Date.parse(post.publishedAt);
  return Number.isNaN(millis) ? null : millis;
}

/**
 * The three newest published posts, newest first (FR-HOME-004). Total and defensive: a post with
 * no `publishedAt`, or one dated in the future relative to `now`, is dropped; the result is a new
 * array sorted `publishedAt` DESC (ties broken by slug so the order is deterministic), capped at
 * `JOURNAL_TEASER_COUNT`. Never throws — the homepage must not blank because one document is odd.
 */
export function selectJournalTeaser(
  posts: readonly JournalPost[],
  now: Date,
  limit: number = JOURNAL_TEASER_COUNT,
): JournalPost[] {
  const nowMillis = now.getTime();
  const published = posts.filter((post) => {
    const millis = publishedAtMillis(post);
    return millis !== null && millis <= nowMillis;
  });
  return published
    .slice()
    .sort((a, b) => {
      const byDate = (publishedAtMillis(b) ?? 0) - (publishedAtMillis(a) ?? 0);
      if (byDate !== 0) return byDate;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    })
    .slice(0, limit);
}

/** IST is a fixed +05:30 offset — no DST — so an explicit-timeZone Intl format is exact. */
const IST = 'Asia/Kolkata';

const JOURNAL_DATE = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/**
 * A published date rendered two ways for the card (phase 13c §2.2): a human label ("7 March 2026",
 * never "recently") and the machine `YYYY-MM-DD` for the `<time dateTime>` attribute. Pure and
 * deterministic — the same ISO string yields the same label on every machine, because both the
 * locale and the time zone are pinned. Returns `null` when the date is absent or unparseable, so
 * the card can omit the dateline rather than print "Invalid Date".
 */
export function formatJournalDate(
  publishedAt: string | null,
): { readonly label: string; readonly machine: string } | null {
  if (publishedAt === null) return null;
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime())) return null;
  return { label: JOURNAL_DATE.format(date), machine: publishedAt.slice(0, 10) };
}
