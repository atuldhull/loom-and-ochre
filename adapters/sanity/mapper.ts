import 'server-only';

import {
  findCommercialKeys,
  MODULE_TYPES,
  type CollectionEditorial,
  type HomeModule,
  type JournalPost,
  type Page,
  type PortableText,
} from '@repo/core';
import { z } from 'zod';

/**
 * adapters/sanity/mapper — the Zod trust boundary and the map to `core/content` (phase 12B
 * §2.2, §6 rule 12, DM-10).
 *
 * Every Sanity document is validated here, STRICTLY, on the way in. Two independent guards:
 *
 *  1. The DM-10 DATA guard (`findCommercialKeys`, from core): a document carrying ANY
 *     price-shaped key at any depth — `price`, `priceMinor`, `amount`, `currency`,
 *     `quantity`, `stock`, `availability`, … — is rejected even though phase 12A's SCHEMA
 *     gate passed, because the dataset is a trust boundary, not a friend (rule 12). A rejected
 *     document is treated as an OUTAGE: reported once, then dropped — never mapped, never
 *     returned (the caller's `withLastGood` degrades).
 *  2. The SHAPE guard: the document must have the fields phase 12A froze, with the right
 *     types. Unknown editorial keys are stripped; unknown Portable Text block types pass
 *     through untouched (12D's renderer narrows by `_type`) and never throw.
 *
 * The field names are 12A's exact, closed names — `bodyPortableText`, `heroAltText`,
 * `heroMediaId`, `faqGroups`, `careSections`, `moduleType`, `order`, `moduleOrder`.
 */

/** A document reached us carrying commercial data DM-10 forbids in editorial (rule 12). */
export class ContentBoundaryViolationError extends Error {
  readonly code = 'CONTENT_BOUNDARY_VIOLATION';
  constructor(
    readonly documentType: string,
    readonly offendingPaths: readonly string[],
  ) {
    super(
      `DM-10: ${documentType} carries commercial key(s) ${offendingPaths.join(', ')} — ` +
        `treated as an outage, not rendered`,
    );
    this.name = 'ContentBoundaryViolationError';
  }
}

// --- shared field parsers -----------------------------------------------------------------

/** An absent, null, or empty optional text field normalises to `null`. */
const optionalText = z
  .string()
  .nullish()
  .transform((value) => value ?? null);

/** A required, non-empty string (title, heroAltText, …). */
const requiredText = z.string().min(1);

/** A Portable Text block: any object with a `_type`; every other key is kept (loose). */
const portableTextBlock = z.object({ _type: z.string() }).loose();

/** `bodyPortableText` / `answer` — a possibly-absent array of blocks, normalised to `[]`. */
const portableText = z
  .array(portableTextBlock)
  .nullish()
  .transform((blocks): PortableText => (blocks ?? []) as PortableText);

/** A possibly-absent array of our Postgres uuids (relatedProductIds, moduleOrder). */
const idArray = z
  .array(z.string())
  .nullish()
  .transform((ids) => ids ?? []);

const faqItemSchema = z.object({
  questionId: optionalText,
  question: optionalText,
  answer: portableText,
});

const faqGroupSchema = z.object({
  groupKey: optionalText,
  questions: z
    .array(faqItemSchema)
    .nullish()
    .transform((items) => items ?? []),
});

const careSectionSchema = z.object({
  anchor: requiredText,
  heading: optionalText,
  body: optionalText,
});

// PAGE.studioProfile (phase 14d) — words + Cloudinary media ids only (DM-10). Every field is
// optional and normalises to null/[], so a half-filled profile still maps: the section renders
// what it has and omits what it lacks, and a missing block degrades the section, never the page
// (constraint 3). The DM-10 data guard already ran on the raw document before this shape parses.
const processStillSchema = z.object({
  mediaId: requiredText,
  altText: requiredText,
  caption: optionalText.transform((value) => value ?? ''),
});

const pressLinkSchema = z.object({
  label: requiredText,
  url: requiredText,
});

const studioProfileSchema = z
  .object({
    portraitMediaId: optionalText,
    portraitAltText: optionalText,
    practisingSinceYear: z
      .number()
      .int()
      .nullish()
      .transform((value) => value ?? null),
    oneSentence: optionalText,
    processStills: z
      .array(processStillSchema)
      .nullish()
      .transform((stills) => stills ?? []),
    signatureMediaId: optionalText,
    pressLinks: z
      .array(pressLinkSchema)
      .nullish()
      .transform((links) => links ?? []),
    willNotDo: z
      .array(z.string().min(1))
      .nullish()
      .transform((items) => items ?? []),
  })
  .nullish()
  .transform((profile) => profile ?? null);

// --- the four document shapes -------------------------------------------------------------

const pageObject = z.object({
  slug: requiredText,
  title: requiredText,
  dek: optionalText,
  bodyPortableText: portableText,
  heroMediaId: optionalText,
  heroAltText: requiredText,
  seoTitle: optionalText,
  seoDescription: optionalText,
  robots: optionalText,
  publishedAt: optionalText,
  faqGroups: z
    .array(faqGroupSchema)
    .nullish()
    .transform((groups) => groups ?? []),
  careSections: z
    .array(careSectionSchema)
    .nullish()
    .transform((sections) => sections ?? []),
  studioProfile: studioProfileSchema,
});

const journalPostObject = z.object({
  slug: requiredText,
  title: requiredText,
  dek: optionalText,
  bodyPortableText: portableText,
  heroMediaId: optionalText,
  heroAltText: requiredText,
  publishedAt: optionalText,
  seoTitle: optionalText,
  seoDescription: optionalText,
  relatedProductIds: idArray,
});

const collectionEditorialObject = z.object({
  collectionId: requiredText,
  title: requiredText,
  heroMediaId: optionalText,
  heroAltText: requiredText,
  intro: optionalText,
  moduleOrder: idArray,
});

const homeModuleObject = z.object({
  moduleType: z.enum(MODULE_TYPES),
  order: z.number().int().min(0),
  isHidden: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
  heading: optionalText,
  bodyPortableText: portableText,
  heroMediaId: optionalText,
  heroAltText: requiredText,
  relatedProductIds: idArray,
});

// --- the boundary ------------------------------------------------------------------------

/**
 * Map one raw document, throwing on any boundary or shape failure — the throw is the outage
 * signal `withLastGood` degrades around. The DM-10 data guard runs FIRST, on the raw document,
 * so a commercial key is caught before the shape schema strips anything, and the log names
 * DM-10 rather than emitting a generic Zod message. The shape schema then validates and maps.
 */
function mapDocument<T>(documentType: string, shape: z.ZodType<T>, raw: unknown): T {
  const commercialKeys = findCommercialKeys(raw);
  if (commercialKeys.length > 0) {
    throw new ContentBoundaryViolationError(documentType, commercialKeys);
  }
  return shape.parse(raw);
}

export const mapPage = (raw: unknown): Page => mapDocument('PAGE', pageObject, raw);

export const mapJournalPost = (raw: unknown): JournalPost =>
  mapDocument('JOURNAL_POST', journalPostObject, raw);

export const mapJournalPosts = (raw: unknown): JournalPost[] =>
  z.array(z.unknown()).parse(raw).map(mapJournalPost);

export const mapCollectionEditorial = (raw: unknown): CollectionEditorial =>
  mapDocument('COLLECTION_EDITORIAL', collectionEditorialObject, raw);

export const mapHomeModule = (raw: unknown): HomeModule =>
  mapDocument('HOME_MODULE', homeModuleObject, raw);

export const mapHomeModules = (raw: unknown): HomeModule[] =>
  z.array(z.unknown()).parse(raw).map(mapHomeModule);
