import { z } from 'zod';

import { findCommercialKeys } from './dm10';
import type { PortableText } from './types';

/**
 * core/content/home-modules — the homepage module contract (phase 13b §2.1, canon §8.2 #40,
 * PRD §5.1.1, DM-10).
 *
 * Framework-free and PURE: `orderHomeModules` takes `unknown[]` and returns the ordered domain
 * modules with no `await`, no fetch, no ORM type and no React. The allowlist is CLOSED (canon
 * §8.2 #40): Aarti reorders and hides modules from the CMS; she cannot invent one, and — DM-10
 * — she cannot put a price, a stock level or an availability into one.
 *
 * `HOME_MODULE_TYPES` is load-bearing: phase 47 (`content.reorderHomeModules`) imports THIS
 * exact constant and refuses any type not in it, and phase 47 expects the value
 * `ONE_OF_A_KIND_SPOTLIGHT` (§1.2). The phase-12A Sanity schema froze the write-side spellings
 * `ONE_OF_ONE` and `JOURNAL`; the read side speaks `ONE_OF_A_KIND_SPOTLIGHT` and
 * `JOURNAL_TEASER`, and the ONE place the two vocabularies meet is `SANITY_MODULE_TYPE` below.
 */

export const HOME_MODULE_TYPES = [
  'HERO',
  'FEATURED_COLLECTION',
  'NEW_ARRIVALS',
  'ONE_OF_A_KIND_SPOTLIGHT',
  'MAKER',
  'PROCESS',
  'CATEGORY_TILES',
  'TESTIMONIALS',
  'JOURNAL_TEASER',
  'INSTAGRAM',
  'NEWSLETTER',
] as const;

export type HomeModuleType = (typeof HOME_MODULE_TYPES)[number];

/**
 * The resolved DOMAIN module (phase 13b §2.1). The phase prose calls this shape `HomeModule`,
 * but `core/content` already exports a phase-12 `HomeModule` (the Sanity mapper's output, which
 * still carries the write-side field names `moduleType`/`order`/`bodyPortableText`), so the
 * resolved 13b projection is exported here as `HomeModuleView` to avoid a name clash. The field
 * mapping (`moduleType → type`, `order → position`, `heading → headline`, Portable Text →
 * `body`) happens inside `orderHomeModules` and nowhere else.
 */
export type HomeModuleView = {
  readonly type: HomeModuleType;
  /** From Sanity `order` — a sequence position, never the Order entity (DM-10 homonym-exempt). */
  readonly position: number;
  readonly isHidden: boolean;
  /** From `heading` — words only. */
  readonly headline?: string | undefined;
  /** Plain text extracted from `bodyPortableText` — words only. */
  readonly body?: string | undefined;
  /** Our Postgres `Media` uuid. */
  readonly heroMediaId?: string | undefined;
  /** Words only; the renderer falls back to the Postgres `Media.altText` when this is absent. */
  readonly heroAltText?: string | undefined;
  /** From `relatedProductIds[0]` — our Postgres `Product` uuid. */
  readonly productId?: string | undefined;
};

/**
 * The write-side → read-side type map (§1.2). The phase-12A schema's `moduleType` list is the
 * left column; the 13b domain vocabulary is the right. Domain spellings are ALSO accepted, so a
 * caller that already speaks the read-side vocabulary is not surprised. Anything not in this map
 * is an unknown module type and is dropped.
 */
const SANITY_MODULE_TYPE: Readonly<Record<string, HomeModuleType>> = {
  HERO: 'HERO',
  FEATURED_COLLECTION: 'FEATURED_COLLECTION',
  NEW_ARRIVALS: 'NEW_ARRIVALS',
  ONE_OF_ONE: 'ONE_OF_A_KIND_SPOTLIGHT',
  MAKER: 'MAKER',
  PROCESS: 'PROCESS',
  CATEGORY_TILES: 'CATEGORY_TILES',
  TESTIMONIALS: 'TESTIMONIALS',
  JOURNAL: 'JOURNAL_TEASER',
  INSTAGRAM: 'INSTAGRAM',
  NEWSLETTER: 'NEWSLETTER',
  ONE_OF_A_KIND_SPOTLIGHT: 'ONE_OF_A_KIND_SPOTLIGHT',
  JOURNAL_TEASER: 'JOURNAL_TEASER',
};

/**
 * The shape guard. `moduleType` and `order` are the only required fields — a module without a
 * sequence position is a mistake, not a module, and is dropped (AC 2: `{moduleType:'HERO'}` with
 * no `order` drops). `heroAltText` is OPTIONAL here: it may live in Postgres `Media.altText`
 * instead, and the renderer resolves the fallback (§2.1 alt-text rule). Unknown keys are stripped
 * by Zod — but the DM-10 guard runs on the RAW object FIRST, so a stripped price key still trips.
 */
const portableTextBlock = z.object({ _type: z.string() }).loose();

const rawHomeModuleSchema = z.object({
  _id: z.string().min(1).optional(),
  moduleType: z.string(),
  order: z.number().int().min(0),
  isHidden: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
  heading: z.string().nullish(),
  body: z.string().nullish(),
  bodyPortableText: z.array(portableTextBlock).nullish(),
  heroMediaId: z.string().nullish(),
  heroAltText: z.string().nullish(),
  relatedProductIds: z.array(z.string()).nullish(),
});

type RawHomeModule = z.infer<typeof rawHomeModuleSchema>;

/**
 * Concatenate the plain text of a Portable Text body's `block`-type spans. Deliberately lossy —
 * home-module copy is a headline and one short paragraph, not rich editorial — and defensive: an
 * unknown block type or a missing `children` array contributes nothing and never throws.
 */
export function plainTextFromPortableText(blocks: PortableText | null | undefined): string {
  if (blocks === null || blocks === undefined) return '';
  const parts: string[] = [];
  for (const block of blocks) {
    if (block._type !== 'block') continue;
    const children = (block as { children?: unknown }).children;
    if (!Array.isArray(children)) continue;
    for (const child of children) {
      if (
        child !== null &&
        typeof child === 'object' &&
        typeof (child as { text?: unknown }).text === 'string'
      ) {
        parts.push((child as { text: string }).text);
      }
    }
  }
  return parts.join('').trim();
}

/** Normalise a nullish string to an optional non-empty one — an empty string is omitted, not kept. */
function nonEmpty(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function buildView(type: HomeModuleType, raw: RawHomeModule): HomeModuleView {
  const bodyPlain = nonEmpty(raw.body) ?? nonEmpty(plainTextFromPortableText(raw.bodyPortableText));
  const productId =
    raw.relatedProductIds !== null &&
    raw.relatedProductIds !== undefined &&
    raw.relatedProductIds.length > 0
      ? raw.relatedProductIds[0]
      : undefined;
  return {
    type,
    position: raw.order,
    isHidden: false,
    headline: nonEmpty(raw.heading),
    body: bodyPlain,
    heroMediaId: nonEmpty(raw.heroMediaId),
    heroAltText: nonEmpty(raw.heroAltText),
    productId,
  };
}

/** A dropped-document report. Pure code cannot reach Sentry, so the caller passes the seam. */
export type HomeModuleDropReporter = (reason: string, detail: string) => void;

type Candidate = {
  readonly view: HomeModuleView;
  readonly documentId: string | null;
  readonly index: number;
};

/** Deterministic tie-break: lower `documentId` wins; a document with no id sorts last. */
function compareDocumentId(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

/** True when `next` should replace `current` as the kept instance of a type. */
function replaces(next: Candidate, current: Candidate): boolean {
  if (next.view.position !== current.view.position) {
    return next.view.position < current.view.position;
  }
  const byDoc = compareDocumentId(next.documentId, current.documentId);
  if (byDoc !== 0) return byDoc < 0;
  return next.index < current.index;
}

/**
 * Validate, drop and order the raw home-module documents (phase 13b §2.1, AC 2).
 *
 * The pipeline, in order, for each raw document:
 *  1. DM-10 on the RAW keys — a price-shaped key at any depth drops the whole document and is
 *     reported (rule 12: the dataset is a trust boundary, so a key Zod would otherwise strip
 *     still trips here);
 *  2. shape validation — a document missing `moduleType`/`order` or carrying the wrong types is
 *     dropped;
 *  3. unknown `moduleType` — dropped;
 *  4. `isHidden` — dropped.
 * Then: keep ONE instance per type (lowest `order` wins; equal `order` → lower `documentId` →
 * lower input index), and sort by `position` ASC. NEVER throws — a bad document is dropped, not
 * fatal (a Sanity glitch must not blank the homepage).
 */
export function orderHomeModules(
  raw: readonly unknown[],
  report: HomeModuleDropReporter = () => {},
): HomeModuleView[] {
  const candidates: Candidate[] = [];

  raw.forEach((item, index) => {
    const commercialKeys = findCommercialKeys(item);
    if (commercialKeys.length > 0) {
      // DM-10: never rendered, reported to the Sentry seam the caller supplied.
      report('DM10_COMMERCIAL_KEY', commercialKeys.join(', '));
      return;
    }

    const parsed = rawHomeModuleSchema.safeParse(item);
    if (!parsed.success) return;

    const type = SANITY_MODULE_TYPE[parsed.data.moduleType];
    if (type === undefined) return; // unknown module type — dropped
    if (parsed.data.isHidden) return; // hidden — dropped

    candidates.push({
      view: buildView(type, parsed.data),
      documentId: parsed.data._id ?? null,
      index,
    });
  });

  const byType = new Map<HomeModuleType, Candidate>();
  for (const candidate of candidates) {
    const current = byType.get(candidate.view.type);
    if (current === undefined || replaces(candidate, current)) {
      byType.set(candidate.view.type, candidate);
    }
  }

  return [...byType.values()]
    .sort((a, b) => {
      if (a.view.position !== b.view.position) return a.view.position - b.view.position;
      const byDoc = compareDocumentId(a.documentId, b.documentId);
      if (byDoc !== 0) return byDoc;
      return a.index - b.index;
    })
    .map((candidate) => candidate.view);
}
