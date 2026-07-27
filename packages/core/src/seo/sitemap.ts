import type { HashPort } from '../spam/ports';

/**
 * core/seo/sitemap — the deterministic sitemap serialisers (phase 15b §2.1; PRD §17.5.1
 * SM-1…SM-5, SEO-11, SEO-12, SEO-13, §17.8 PG-10).
 *
 * Framework-free and pure: entries in, XML string out. No I/O, no clock, no ORM type, no
 * `next/*`. The six routes assemble their entries from the repository and the content port
 * and hand them here; this file is the only place a sitemap byte is written.
 *
 * **Byte-identical output is engineered here, not hoped for (SM-2 / SEO-13).** Three sources
 * of nondeterminism exist and all three are closed:
 *   (a) every entry is SORTED by `loc` ascending before serialising — the DB's row order,
 *       the shuffle of a `Map` iteration and a re-ordered join can never reach the bytes;
 *   (b) every `lastmod` is a fixed-precision UTC ISO-8601 string derived from the entity's
 *       `updatedAt` (`formatLastmod`) — never a locale formatter, never `Date.prototype
 *       .toString`, and never `new Date()`: THE WORD `Date` IS CONSTRUCTED HERE ONLY FROM A
 *       CALLER-SUPPLIED VALUE, so the clock cannot leak into a file;
 *   (c) nothing else is emitted — no generation timestamp, no comment, no build id.
 *
 * `contentHash` is the SHA-256 of those bytes (15c keys its idempotency on it). It takes the
 * `HashPort` because `core/` compiles with `types: []` and has neither `node:crypto` nor a
 * `crypto` global — the same seam, and the same reason, as `core/spam` (canon §3, §10: a
 * hand-rolled digest inside `core/` is exactly the cleverness that is forbidden). The phase
 * prompt wrote `contentHash(xml: string): string`; canon outranks it, so the port is the
 * second argument.
 */

/** One `<url>`. `images` is only ever populated for `sitemap-images.xml` (SM-4/SM-5). */
export type SitemapEntry = {
  readonly loc: string;
  /** W3C datetime from the entity's real `updatedAt`. `null` ⇒ NO `<lastmod>` is emitted. */
  readonly lastmod: string | null;
  /** Absolute image delivery URLs. `<image:loc>` and nothing else (SM-4). */
  readonly images?: readonly string[] | undefined;
};

/** One child of the sitemap index. Its `lastmod` is the MAX of the child's own entries. */
export type SitemapChild = {
  readonly loc: string;
  readonly lastmod: string | null;
};

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';
const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const IMAGE_NS = 'http://www.google.com/schemas/sitemap-image/1.1';

/** The five characters XML cannot carry raw. A slug never contains one; hostile input might. */
export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/**
 * SM-2: a W3C datetime at FIXED precision (`YYYY-MM-DDTHH:MM:SSZ`), always UTC, derived from
 * the value the caller read off the entity. Milliseconds are dropped so two equal instants
 * cannot serialise two ways. An absent or unparseable value returns `null`, and the caller
 * emits no `<lastmod>` at all — an omitted date is honest; a fabricated one is not, and a
 * `lastmod` that always equals "today" is ignored by Google (SM-2's own reasoning).
 */
export function formatLastmod(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = typeof value === 'string' ? new Date(value) : value;
  const millis = date.getTime();
  if (Number.isNaN(millis)) return null;
  return `${date.toISOString().slice(0, 19)}Z`;
}

/** The later of two W3C datetimes; `null` only when both are absent. Pure string compare. */
function laterOf(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a >= b ? a : b;
}

/**
 * §17.5.1: the sitemap index's `<lastmod>` for a child is the MAX of that child's entries'
 * `lastmod` — never `now()`. Same rule, same reason, as SM-2: a file whose date always says
 * "today" stops being a freshness signal.
 */
export function maxLastmod(entries: readonly SitemapEntry[]): string | null {
  return entries.reduce<string | null>((latest, entry) => laterOf(latest, entry.lastmod), null);
}

/**
 * Sort by `loc` ascending and drop a duplicate `loc` (a duplicate URL in a sitemap is an
 * error, not a hint). Codepoint order, not `localeCompare` — a locale-aware collation is
 * exactly the kind of environment dependence SEO-13 forbids.
 */
function canonicalOrder(entries: readonly SitemapEntry[]): SitemapEntry[] {
  const byLoc = new Map<string, SitemapEntry>();
  for (const entry of entries) {
    if (!byLoc.has(entry.loc)) byLoc.set(entry.loc, entry);
  }
  // Two equal `loc`s cannot reach the comparator — the Map above has already deduplicated
  // them — so the comparator has two arms, not three.
  return [...byLoc.values()].sort((a, b) => (a.loc < b.loc ? -1 : 1));
}

/**
 * `<urlset>` — one `<url>` per entry, in `loc` order. **No `<changefreq>` and no `<priority>`
 * (SM-3: Google ignores both; emitting them is noise.)** The image namespace is declared only
 * when an entry actually carries images, so the five non-image files stay minimal.
 */
export function buildUrlSet(entries: readonly SitemapEntry[]): string {
  const ordered = canonicalOrder(entries);
  // PG-10: only page 1 of a PLP is ever in a sitemap. Deeper pages are discovered by crawling
  // the real `<a href>` pagination. This is a THROW rather than a filter because a `?page=2`
  // URL is 200, `index` and self-canonical, so SEO-12's crawl would wave it through — the rule
  // has to be enforced where the bytes are written or it is not enforced at all.
  for (const entry of ordered) {
    if (entry.loc.includes('?page=') || entry.loc.includes('&page=')) {
      throw new Error(
        `PG-10: a paginated URL may never appear in a sitemap; got ${entry.loc}. ` +
          'Emit page 1 only — deeper pages are discovered by crawling the pagination links.',
      );
    }
  }
  const hasImages = ordered.some((entry) => (entry.images ?? []).length > 0);
  const lines: string[] = [XML_DECLARATION];
  lines.push(
    hasImages
      ? `<urlset xmlns="${SITEMAP_NS}" xmlns:image="${IMAGE_NS}">`
      : `<urlset xmlns="${SITEMAP_NS}">`,
  );
  for (const entry of ordered) {
    lines.push('  <url>');
    lines.push(`    <loc>${escapeXml(entry.loc)}</loc>`);
    if (entry.lastmod !== null) lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
    // SM-4: `<image:loc>` and NO other image child element. `image:caption`, `image:title`,
    // `image:license` and `image:geo_location` were deprecated by Google in 2022.
    for (const image of entry.images ?? []) {
      lines.push('    <image:image>');
      lines.push(`      <image:loc>${escapeXml(image)}</image:loc>`);
      lines.push('    </image:image>');
    }
    lines.push('  </url>');
  }
  lines.push('</urlset>');
  return `${lines.join('\n')}\n`;
}

/** `<sitemapindex>` — the five children, in `loc` order, each with its max-of-entries date. */
export function buildSitemapIndex(children: readonly SitemapChild[]): string {
  const ordered = canonicalOrder(
    children.map((child) => ({ loc: child.loc, lastmod: child.lastmod })),
  );
  const lines: string[] = [XML_DECLARATION, `<sitemapindex xmlns="${SITEMAP_NS}">`];
  for (const child of ordered) {
    lines.push('  <sitemap>');
    lines.push(`    <loc>${escapeXml(child.loc)}</loc>`);
    if (child.lastmod !== null) lines.push(`    <lastmod>${escapeXml(child.lastmod)}</lastmod>`);
    lines.push('  </sitemap>');
  }
  lines.push('</sitemapindex>');
  return `${lines.join('\n')}\n`;
}

/**
 * SHA-256 of the serialised bytes, lowercase hex. Two runs over unchanged data MUST produce
 * the same hash — if they do not, the bug is in the entries, not in this function (SEO-13).
 */
export function contentHash(xml: string, hash: HashPort): string {
  return hash.sha256Hex(xml);
}
