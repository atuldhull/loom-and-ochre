/**
 * core/content/types — the domain shapes the CMS pipe returns (phase 12B §2.1).
 *
 * Framework-free. `core/` never imports the Sanity SDK, never sees a GROQ string and holds
 * no `any` (canon §3, §6 rule 12). These types are built from the EXACT field names phase
 * 12A froze on the four Sanity document types — `bodyPortableText` (never `body`),
 * `heroAltText`, `heroMediaId`, `faqGroups`, `careSections`, `moduleType`, `order`,
 * `moduleOrder`. Phases 13 and 14 read these types; they are load-bearing and closed.
 */

/**
 * The result envelope every read crosses (FR-CMS-006, canon §13.9 DEGRADED).
 *
 * `degraded: false` — Sanity answered and the document validated. `degraded: true` — the
 * live read failed (outage, timeout, invalid document, or a dead cache) and `data` is
 * either the last-good body from Redis or `null` on a cold cache. A `null` `data` with
 * `degraded: false` is a legitimate "no such document", NOT an outage — the two are
 * distinguishable on purpose, because 12D renders them differently.
 */
export type ContentResult<T> = { readonly data: T | null; readonly degraded: boolean };

/**
 * Portable Text is opaque structured prose. We keep the domain shape deliberately loose —
 * a list of blocks each carrying a `_type` discriminant and arbitrary further keys — so an
 * unknown block type never throws at the boundary (12D's renderer narrows by `_type`). The
 * closed custom blocks phase 12A registered are `imageBlock` (`mediaId` + `altText`),
 * `productBlock` (`productId` only — the price/title/availability are read live from
 * Postgres, DM-10) and `pullQuote`.
 */
export type PortableTextBlock = { readonly _type: string; readonly [key: string]: unknown };
export type PortableText = readonly PortableTextBlock[];

/**
 * The eleven locked home-module types, in canon §8.2 #40 order (HERO … NEWSLETTER). Phase
 * 12A's `MODULE_TYPES` in `sanity/schema/home-module.ts` is the source of truth on the write
 * side; `core/` cannot import from `sanity/`, so the closed union is restated here on the
 * read side. Phase 13 owns `core/content/home-modules.ts` and the richer projection — this
 * is only the type the mapper validates against.
 */
export const MODULE_TYPES = [
  'HERO',
  'FEATURED_COLLECTION',
  'NEW_ARRIVALS',
  'ONE_OF_ONE',
  'MAKER',
  'PROCESS',
  'CATEGORY_TILES',
  'TESTIMONIALS',
  'JOURNAL',
  'INSTAGRAM',
  'NEWSLETTER',
] as const;

export type ModuleType = (typeof MODULE_TYPES)[number];

/** One FAQ question and its Portable Text answer (PAGE.faqGroups[].questions[]). */
export type FaqItem = {
  readonly questionId: string | null;
  readonly question: string | null;
  readonly answer: PortableText;
};

/** A titled group of FAQ questions (PAGE.faqGroups[]). */
export type FaqGroup = {
  readonly groupKey: string | null;
  readonly questions: readonly FaqItem[];
};

/**
 * One care section, keyed by one of the five closed `care` anchors phase 12A validated on
 * write (canon §4.2). We do NOT re-validate the anchor value here — 12A's Studio rule is the
 * gate — but we surface it as a plain string for 12D's accordion.
 */
export type CareSection = {
  readonly anchor: string;
  readonly heading: string | null;
  readonly body: string | null;
};

/** One captioned process still on the Artisan story (PAGE.studioProfile.processStills[]). */
export type ProcessStill = {
  readonly mediaId: string;
  readonly altText: string;
  readonly caption: string;
};

/** One press / elsewhere-on-the-web link (PAGE.studioProfile.pressLinks[]) — feeds Person `sameAs`. */
export type PressLink = {
  readonly label: string;
  readonly url: string;
};

/**
 * The Artisan Profile block (PAGE.studioProfile, phase 14d; PRD §12.2.1). Words and Cloudinary
 * media ids ONLY (DM-10) — a portrait, a signature, process stills, the year she began, her one
 * sentence, press links and a "what I will not do" list. The numbers strip reads counts from
 * Postgres, NEVER from here. Optional on the domain type: a PAGE without it degrades the section,
 * never the page (phase 14d constraint 3). Fields are individually nullable because the mapper
 * validates loosely — a half-filled profile still renders what it has.
 */
export type StudioProfile = {
  readonly portraitMediaId: string | null;
  readonly portraitAltText: string | null;
  readonly practisingSinceYear: number | null;
  readonly oneSentence: string | null;
  readonly processStills: readonly ProcessStill[];
  readonly signatureMediaId: string | null;
  readonly pressLinks: readonly PressLink[];
  readonly willNotDo: readonly string[];
};

/** PAGE — a marketing / editorial page (About, Care, Shipping, …). */
export type Page = {
  readonly slug: string;
  readonly title: string;
  readonly dek: string | null;
  readonly bodyPortableText: PortableText;
  readonly heroMediaId: string | null;
  readonly heroAltText: string;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly robots: string | null;
  readonly publishedAt: string | null;
  readonly faqGroups: readonly FaqGroup[];
  readonly careSections: readonly CareSection[];
  /** The Artisan story block — present only on PAGE:studio (phase 14d). `null` everywhere else. */
  readonly studioProfile: StudioProfile | null;
};

/** JOURNAL_POST — an editorial story (never "blog", canon; phase 12A §4.2). */
export type JournalPost = {
  readonly slug: string;
  readonly title: string;
  readonly dek: string | null;
  readonly bodyPortableText: PortableText;
  readonly heroMediaId: string | null;
  readonly heroAltText: string;
  readonly publishedAt: string | null;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly relatedProductIds: readonly string[];
};

/** COLLECTION_EDITORIAL — the editorial layer for a Collection, keyed by our uuid (DM-10). */
export type CollectionEditorial = {
  readonly collectionId: string;
  readonly title: string;
  readonly heroMediaId: string | null;
  readonly heroAltText: string;
  readonly intro: string | null;
  readonly moduleOrder: readonly string[];
};

/** HOME_MODULE — one configurable band of the homepage. `order` is a SEQUENCE position. */
export type HomeModule = {
  readonly moduleType: ModuleType;
  readonly order: number;
  readonly isHidden: boolean;
  readonly heading: string | null;
  readonly bodyPortableText: PortableText;
  readonly heroMediaId: string | null;
  readonly heroAltText: string;
  readonly relatedProductIds: readonly string[];
};
