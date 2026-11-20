/**
 * Tiny Portable Text builders for the seed page bodies (phase 12D §2.6).
 *
 * These produce the exact block shape the storefront renderer reads — the standard `block`
 * with `_type`, `style`, `children[].text` — plus the three closed custom blocks (12A). Keys
 * are generated so the documents read like real Sanity content; the renderer keys off array
 * index, so `_key` is cosmetic here.
 */

let counter = 0;
function key(): string {
  counter += 1;
  return `k${String(counter)}`;
}

type Span = { _type: 'span'; _key: string; text: string; marks: string[] };
export type SeedBlock = Record<string, unknown>;

function span(text: string): Span {
  return { _type: 'span', _key: key(), text, marks: [] };
}

/** A paragraph. */
export function p(text: string): SeedBlock {
  return { _type: 'block', _key: key(), style: 'normal', markDefs: [], children: [span(text)] };
}

/** One linked run inside a rich paragraph. */
export type LinkedText = { readonly text: string; readonly href: string };

/**
 * A paragraph with inline links (phase 12E §2.2: every FAQ answer links to the page that owns
 * the truth). String parts render plain; `{ text, href }` parts become link-annotated spans —
 * the exact `markDefs`/`marks` shape the storefront renderer reads.
 */
export function pLinked(...parts: readonly (string | LinkedText)[]): SeedBlock {
  const markDefs: { _key: string; _type: 'link'; href: string }[] = [];
  const children: Span[] = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      children.push(span(part));
    } else {
      const defKey = key();
      markDefs.push({ _key: defKey, _type: 'link', href: part.href });
      children.push({ ...span(part.text), marks: [defKey] });
    }
  }
  return { _type: 'block', _key: key(), style: 'normal', markDefs, children };
}

/** A section heading (H2 in the rendered page — the page owns the only H1). */
export function h2(text: string): SeedBlock {
  return { _type: 'block', _key: key(), style: 'h2', markDefs: [], children: [span(text)] };
}

/** A sub-heading (H3). */
export function h3(text: string): SeedBlock {
  return { _type: 'block', _key: key(), style: 'h3', markDefs: [], children: [span(text)] };
}

/** One bullet-list item (consecutive items are grouped into a <ul> by the renderer). */
export function bullet(text: string): SeedBlock {
  return {
    _type: 'block',
    _key: key(),
    style: 'normal',
    listItem: 'bullet',
    level: 1,
    markDefs: [],
    children: [span(text)],
  };
}

/** A pull quote (12A's `pullQuote` object). */
export function pullQuote(quote: string, attribution?: string): SeedBlock {
  const block: SeedBlock = { _type: 'pullQuote', _key: key(), quote };
  if (attribution !== undefined) block['attribution'] = attribution;
  return block;
}

/** A productBlock (12A) — our Postgres uuid only; the storefront hydrates the rest live. */
export function productBlock(productId: string): SeedBlock {
  return { _type: 'productBlock', _key: key(), productId };
}

/** One FAQ question (12A's `faqGroups[].questions[]` shape, GROQ-flattened). */
export type SeedFaqItem = {
  _key: string;
  questionId: string;
  question: string;
  answer: SeedBlock[];
};

/** One FAQ group (12A's `faqGroups[]` shape). `groupKey` doubles as the visible `<h2>`. */
export type SeedFaqGroup = {
  _key: string;
  groupKey: string;
  questions: SeedFaqItem[];
};

/** One care section (12A's `careSections[]` shape) — `anchor` is a closed `care` Tag value. */
export type SeedCareSection = {
  _key: string;
  anchor: string;
  heading: string;
  body: string;
};

export function faqItem(questionId: string, question: string, answer: SeedBlock[]): SeedFaqItem {
  return { _key: key(), questionId, question, answer };
}

export function faqGroup(groupKey: string, questions: SeedFaqItem[]): SeedFaqGroup {
  return { _key: key(), groupKey, questions };
}

export function careSection(anchor: string, heading: string, body: string): SeedCareSection {
  return { _key: key(), anchor, heading, body };
}

/** One process still on the Artisan story (phase 14d — studioProfile.processStills[]). */
export type SeedProcessStill = { mediaId: string; altText: string; caption: string };

/** The Artisan Profile block (phase 14d — PAGE.studioProfile; words + Cloudinary ids only, DM-10). */
export type SeedStudioProfile = {
  portraitMediaId?: string;
  portraitAltText?: string;
  practisingSinceYear?: number;
  oneSentence?: string;
  processStills?: SeedProcessStill[];
  signatureMediaId?: string;
  pressLinks?: { label: string; url: string }[];
  willNotDo?: string[];
};

/** The raw (GROQ-projected) shape of a seed PAGE — `slug` is the flattened string. */
export type SeedPage = {
  _type: 'PAGE';
  _id: string;
  slug: string;
  title: string;
  dek: string | null;
  bodyPortableText: SeedBlock[];
  heroMediaId: string | null;
  heroAltText: string;
  seoTitle: string | null;
  seoDescription: string | null;
  robots: string | null;
  publishedAt: string | null;
  faqGroups: SeedFaqGroup[];
  careSections: SeedCareSection[];
  /** Present only on PAGE:studio (phase 14d); every other page carries `null`. */
  studioProfile: SeedStudioProfile | null;
};

/** Assemble a PAGE with the fields the mapper requires (heroAltText is required). */
export function page(input: {
  slug: string;
  title: string;
  dek: string;
  seoTitle: string;
  seoDescription: string;
  body: SeedBlock[];
  /** 12E (about): a Cloudinary public id for the LCP hero, with its real alt text. */
  hero?: { mediaId: string; altText: string };
  faqGroups?: SeedFaqGroup[];
  careSections?: SeedCareSection[];
  /** phase 14d (studio): the Artisan Profile block — words + Cloudinary ids only (DM-10). */
  studioProfile?: SeedStudioProfile;
}): SeedPage {
  return {
    _type: 'PAGE',
    _id: `page.${input.slug}`,
    slug: input.slug,
    title: input.title,
    dek: input.dek,
    bodyPortableText: input.body,
    heroMediaId: input.hero?.mediaId ?? null,
    // The mapper requires a non-empty heroAltText (12B). A policy page carries no hero image,
    // so this describes the studio mark that heads the printed version — honest, non-empty.
    heroAltText: input.hero?.altText ?? 'The studio wordmark.',
    seoTitle: input.seoTitle,
    seoDescription: input.seoDescription,
    robots: null,
    publishedAt: '2026-07-01T00:00:00.000Z',
    faqGroups: input.faqGroups ?? [],
    careSections: input.careSections ?? [],
    studioProfile: input.studioProfile ?? null,
  };
}
