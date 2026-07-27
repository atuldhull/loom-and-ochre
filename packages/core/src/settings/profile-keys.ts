import { z } from 'zod';

/**
 * core/settings/profile-keys — the Studio Profile identity registry (phase 34f §2.1; NN-07).
 *
 * The SINGLE source of truth for the fourteen owner-editable `Setting` rows — 34f's nine identity
 * fields plus 34g's Brand and Business groups (the shop name, tagline, legal entity, business
 * address and tax id): the form's fields, the `studioProfile.update` action's validation, and the
 * tests all read this one table. A fifteenth field, or a schema that disagrees with the form, is a
 * bug this file exists to make impossible.
 *
 * FRAMEWORK-FREE, like the rest of `core/`: Zod and plain data only — no React, no Next, no ORM,
 * no `any`, no clock, no `process.env`. **Deliberately absent from the core barrel**
 * (`packages/core/src/index.ts`) and reachable only at `@repo/core/settings`: the labels and help
 * strings are the Console's copy and have no business in the public storefront bundle.
 *
 * WHY THESE ARE `Setting` ROWS AND NEVER ENV VARS (NN-07): every one of them is a value the owner
 * changes herself, from her phone, with no deploy — her name, her town, her email. A tunable an
 * owner might change belongs in the `Setting` table, never an env var / `NEXT_PUBLIC_*`.
 *
 * **This registry owns a DISJOINT key set from 40a's admin `keys.ts`** (the twelve ops tunables)
 * and a DIFFERENT action id (`studioProfile.update` vs `setting.update`). The two never collide.
 */

/**
 * The fourteen owner-editable keys, in the order they read on the public site. Phase 34g prepended
 * the Brand and Business groups (the shop's own name is the topmost thing on every page and the
 * first thing an owner looks for); the nine identity keys 34f built follow, heading → contact.
 */
export const PROFILE_KEY_NAMES = [
  // Brand (34g) — the wordmark, every page title, every JSON-LD name, the enquiry emails.
  'brandName',
  'brandTagline',
  // Business (34g) — the legally-binding text on the terms/privacy/GPSR pages and later invoices.
  'legalEntityName',
  'businessAddress',
  'taxId',
  // Identity (34f) — the maker.
  'artisanName',
  'studioTown',
  'artisanOneLine',
  'artisanYearsPractising',
  'artisanPortraitMediaId',
  'studioEmail',
  'whatsappNumber',
  'instagramHandle',
  'studioPostalAddress',
] as const;

export type ProfileKey = (typeof PROFILE_KEY_NAMES)[number];

/**
 * The three labelled sections the screen renders, in top-to-bottom order (34g §2.3). Brand and
 * Business sit ABOVE Identity so the shop name is the first field the owner meets.
 */
export const PROFILE_GROUPS = ['Brand', 'Business', 'Identity'] as const;
export type ProfileGroup = (typeof PROFILE_GROUPS)[number];

/**
 * The published postal address — a STRUCTURED object, because that is how the storefront already
 * stores and renders it (`db/repositories/settings.ts` → the contact page `<address>` AND the
 * `PostalAddress` JSON-LD node, phase 14f). Every part is optional: §17.11.8 is explicit that a
 * maker working from home publishes a locality and no street line if she chooses.
 *
 * **This is a forced deviation from the 34f prompt's "multiline string".** The disk stores a
 * structured object and two public surfaces consume its named parts; a flat string could not feed
 * the structured schema.org node without a rendering regression. Disk wins (reported).
 */
export type StudioPostalAddressValue = {
  readonly streetAddress: string | null;
  readonly addressLocality: string | null;
  readonly addressRegion: string | null;
  readonly postalCode: string | null;
  readonly addressCountry: string | null;
};

/** The named parts of the postal address, in the order they render. */
export const POSTAL_ADDRESS_PARTS = [
  'streetAddress',
  'addressLocality',
  'addressRegion',
  'postalCode',
  'addressCountry',
] as const;

export type PostalAddressPart = (typeof POSTAL_ADDRESS_PARTS)[number];

/** A trimmed non-empty string, or `null`. The one coercion the whole registry leans on. */
function trimmedOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * `instagramHandle` is stored as a BARE handle — this strips a leading `@` and any
 * `instagram.com/` prefix ON SAVE (§2.1: normalise, do not merely reject). `@handle` and a pasted
 * profile URL both collapse to `handle`; the storefront builds the one canonical profile URL.
 */
export function normaliseInstagramHandle(value: unknown): string | null {
  const raw = trimmedOrNull(value);
  if (raw === null) return null;
  const handle = raw
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .replace(/\/+$/, '')
    .trim();
  return handle === '' ? null : handle;
}

// ── The nine value schemas. Each accepts the WIRE form (what the Console form sends) and outputs
//    the STORAGE value the `Setting` row holds. Optional keys accept `''`/null as "clear". ──────

/** A required trimmed string, 1..max. */
function requiredString(max: number): z.ZodType<string, string> {
  return z.string().trim().min(1).max(max);
}

/**
 * An OPTIONAL string, `1..max` when present, or `null`/absent (34g). `undefined` stays `undefined`
 * so an omitted key is not cleared by a partial patch; an explicit `''`/`null` clears to `null`.
 * Only OUTER whitespace is trimmed — internal newlines survive, so a multi-line `businessAddress`
 * is stored verbatim (the registry test asserts this).
 */
function optionalString(max: number): z.ZodType<string | null | undefined> {
  return z.preprocess((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed === '' ? null : trimmed;
    }
    return value;
  }, z.union([z.undefined(), z.null(), z.string().max(max)]));
}

/** An E.164 number: `+` then 8–15 digits, no leading zero. `wa.me` gets digits from it downstream. */
const E164 = /^\+[1-9]\d{7,14}$/;

/** A bare Instagram handle: letters, digits, dot and underscore, 1..30 (Instagram's own charset). */
const INSTAGRAM_HANDLE = /^[A-Za-z0-9._]{1,30}$/;

// ── Brand + Business (34g). `brandName` is the only REQUIRED (not merely go-live) new key: the
//    site cannot render a title or a JSON-LD name without one, so it validates like `artisanName`.
const brandNameSchema = requiredString(60);
const brandTaglineSchema = optionalString(120);
const legalEntityNameSchema = optionalString(160);
const businessAddressSchema = optionalString(500);
const taxIdSchema = optionalString(32);

const artisanNameSchema = requiredString(80);
const studioTownSchema = requiredString(120);
const artisanOneLineSchema = requiredString(280);

// `undefined` MUST pass through as `undefined` so an ABSENT key stays absent (a partial patch does
// not clear the keys it omits). Only an EXPLICIT `''`/`null` clears — the action distinguishes the
// two, and Zod's `z.preprocess` runs even on `undefined`, so each of these guards it first.

/** Years practising: `1..80`, or null when cleared. The wire sends a string; a number is accepted too. */
const artisanYearsPractisingSchema = z
  .preprocess((value) => {
    if (value === undefined) return undefined;
    if (value === '' || value === null) return null;
    if (typeof value === 'string') {
      const parsed = Number(value.trim());
      return Number.isFinite(parsed) ? parsed : value; // a non-number falls through and fails
    }
    return value;
  }, z.union([z.undefined(), z.null(), z.number().int().min(1).max(80)]));

/** The portrait pointer: a `Media` uuid, or null when cleared. */
const artisanPortraitMediaIdSchema = z.preprocess(
  (value) => (value === undefined ? undefined : value === '' || value === null ? null : value),
  z.union([z.undefined(), z.null(), z.uuid()]),
);

/**
 * The studio email — validated HARD and required (D2: this is where every `EnquiryNotification`
 * is sent; a malformed value means enquiries go nowhere). Rejected on save, never coerced.
 */
const studioEmailSchema = z
  .string()
  .trim()
  .min(1)
  .max(254)
  .pipe(z.email());

/** WhatsApp: stored as E.164 and nothing else. `9876543210` (no `+`) and a `wa.me/…` URL are rejected. */
const whatsappNumberSchema = z.preprocess(
  (value) => {
    if (value === undefined) return undefined;
    if (value === '' || value === null) return null;
    if (typeof value === 'string') return value.trim();
    return value;
  },
  z.union([z.undefined(), z.null(), z.string().regex(E164, 'a WhatsApp number is + and 8–15 digits')]),
);

/** Instagram: normalised to a bare handle on save (`@handle` and a full URL both accepted). */
const instagramHandleSchema = z.preprocess(
  (value) => (value === undefined ? undefined : normaliseInstagramHandle(value)),
  z.union([
    z.undefined(),
    z.null(),
    z.string().regex(INSTAGRAM_HANDLE, 'an Instagram handle, without the @'),
  ]),
);

/**
 * The postal address — a structured object matching the storefront's stored shape. Each part is
 * trimmed to null; a whole address that is entirely empty stores as `null` (the surface then omits
 * it). The serialised length is bounded so a stray paste cannot fill the ledger.
 */
const studioPostalAddressSchema = z
  .preprocess(
    (value) => (value === '' || value === undefined ? null : value),
    z.union([
      z.null(),
      z.object({
        streetAddress: z.unknown().optional(),
        addressLocality: z.unknown().optional(),
        addressRegion: z.unknown().optional(),
        postalCode: z.unknown().optional(),
        addressCountry: z.unknown().optional(),
      }),
    ]),
  )
  .transform((value): StudioPostalAddressValue | null => {
    if (value === null) return null;
    const address: StudioPostalAddressValue = {
      streetAddress: trimmedOrNull(value.streetAddress),
      addressLocality: trimmedOrNull(value.addressLocality),
      addressRegion: trimmedOrNull(value.addressRegion),
      postalCode: trimmedOrNull(value.postalCode),
      addressCountry: trimmedOrNull(value.addressCountry),
    };
    const published = Object.values(address).some((part) => part !== null);
    return published ? address : null;
  })
  .refine(
    (value) => value === null || JSON.stringify(value).length <= 500,
    'a postal address that long will not fit',
  );

/** The typed, validated profile — every optional key `null` when absent. */
export type StudioProfileValues = {
  readonly brandName: string;
  readonly brandTagline: string | null;
  readonly legalEntityName: string | null;
  readonly businessAddress: string | null;
  readonly taxId: string | null;
  readonly artisanName: string;
  readonly studioTown: string;
  readonly artisanOneLine: string;
  readonly artisanYearsPractising: number | null;
  readonly artisanPortraitMediaId: string | null;
  readonly studioEmail: string;
  readonly whatsappNumber: string | null;
  readonly instagramHandle: string | null;
  readonly studioPostalAddress: StudioPostalAddressValue | null;
};

/** One identity field: its Zod schema, plain-English label, where it appears, and go-live weight. */
export type ProfileKeyDef = {
  readonly key: ProfileKey;
  /** The value schema (wire → storage). The action composes these into a strict partial patch. */
  readonly schema: z.ZodType;
  /** Plain English — never the key name (A11Y-ADM: a real `<label>`). */
  readonly label: string;
  /** Names exactly WHERE on the public site the value appears (§2.1). */
  readonly help: string;
  /** `true` ⇒ counted by the go-live summary line and STRICT in `studioProfile()`. */
  readonly requiredForGoLive: boolean;
  /** The screen section this field renders under (34g §2.3): `Brand` / `Business` / `Identity`. */
  readonly group: ProfileGroup;
};

/**
 * THE REGISTRY. Exactly nine, frozen. Ordered as they read on the public site: the heading and its
 * sub-line, her voice, the numbers, the portrait, then the ways to reach her.
 */
export const PROFILE_SETTING_KEYS: readonly ProfileKeyDef[] = Object.freeze([
  // ── Brand (34g) ──────────────────────────────────────────────────────────────────────────
  {
    key: 'brandName',
    schema: brandNameSchema,
    label: 'Shop name',
    help: 'Your shop’s name in the header and footer, at the end of every page title, in your search-result and social cards, and signed at the bottom of every enquiry email. Changing it renames all of those at once.',
    requiredForGoLive: true,
    group: 'Brand',
  },
  {
    key: 'brandTagline',
    schema: brandTaglineSchema,
    label: 'Tagline',
    help: 'The short line shown under the shop name, and the fallback description of your home page in search results. Leave it empty to show none.',
    requiredForGoLive: false,
    group: 'Brand',
  },
  // ── Business (34g) ───────────────────────────────────────────────────────────────────────
  {
    key: 'legalEntityName',
    schema: legalEntityNameSchema,
    label: 'Registered business name',
    help: 'The legal name that appears on your terms, privacy and product-safety pages — the name your policies bind in law. Often your shop name followed by how you are registered. Needed before the site can go live.',
    requiredForGoLive: true,
    group: 'Business',
  },
  {
    key: 'businessAddress',
    schema: businessAddressSchema,
    label: 'Registered business address',
    help: 'The postal address printed on your terms and privacy pages. A business address is a legal requirement for your terms to bind, so this is needed before the site can go live. Write it over as many lines as you like.',
    requiredForGoLive: true,
    group: 'Business',
  },
  {
    key: 'taxId',
    schema: taxIdSchema,
    label: 'GSTIN / tax registration',
    help: 'Your tax registration number, shown on the legal pages and, later, on invoices. Leave it empty if you are not registered.',
    requiredForGoLive: false,
    group: 'Business',
  },
  // ── Identity (34f) ───────────────────────────────────────────────────────────────────────
  {
    key: 'artisanName',
    schema: artisanNameSchema,
    label: 'Your name',
    help: 'The heading on your Studio page, the maker line on the home page and on every piece, and your name in search results.',
    requiredForGoLive: true,
    group: 'Identity',
  },
  {
    key: 'studioTown',
    schema: studioTownSchema,
    label: 'Where you work',
    help: 'The line under your name on the Studio page, and in your details in search results.',
    requiredForGoLive: true,
    group: 'Identity',
  },
  {
    key: 'artisanOneLine',
    schema: artisanOneLineSchema,
    label: 'One line about your work',
    help: 'The short introduction beside your portrait on the home page.',
    requiredForGoLive: true,
    group: 'Identity',
  },
  {
    key: 'artisanYearsPractising',
    schema: artisanYearsPractisingSchema,
    label: 'Years you have been painting',
    help: 'Shown as “years at the table” in the numbers on your Studio page. Leave it empty to hide it.',
    requiredForGoLive: false,
    group: 'Identity',
  },
  {
    key: 'artisanPortraitMediaId',
    schema: artisanPortraitMediaIdSchema,
    label: 'Your portrait',
    help: 'The photograph of you at the top of your Studio page and beside the maker line on the home page.',
    requiredForGoLive: false,
    group: 'Identity',
  },
  {
    key: 'studioEmail',
    schema: studioEmailSchema,
    label: 'Studio email',
    help: 'Where every enquiry from your contact form is sent, and the address shown on the contact and policy pages. If this is wrong, enquiries go nowhere.',
    requiredForGoLive: true,
    group: 'Identity',
  },
  {
    key: 'whatsappNumber',
    schema: whatsappNumberSchema,
    label: 'WhatsApp number',
    help: 'The WhatsApp button on your contact page and on each piece. Write it in full, starting with + and your country code. Leave it empty to hide the button.',
    requiredForGoLive: false,
    group: 'Identity',
  },
  {
    key: 'instagramHandle',
    schema: instagramHandleSchema,
    label: 'Instagram handle',
    help: 'Linked from your Studio page and footer, and connected to your name in search results. Just the handle — no @, no link. Leave it empty to hide it.',
    requiredForGoLive: false,
    group: 'Identity',
  },
  {
    key: 'studioPostalAddress',
    schema: studioPostalAddressSchema,
    label: 'Postal address',
    help: 'Shown on your contact page and policy pages. A business address is a legal requirement for your terms to bind, so this is needed before the site can go live.',
    requiredForGoLive: true,
    group: 'Identity',
  },
]);

/** The registry, indexed by key, for the action and the reader. */
export const PROFILE_KEY_BY_NAME: Readonly<Record<ProfileKey, ProfileKeyDef>> = Object.freeze(
  Object.fromEntries(PROFILE_SETTING_KEYS.map((def) => [def.key, def])) as Record<
    ProfileKey,
    ProfileKeyDef
  >,
);

/** The keys required before the site can go live, in registry order. */
export const REQUIRED_PROFILE_KEYS: readonly ProfileKey[] = PROFILE_SETTING_KEYS.filter(
  (def) => def.requiredForGoLive,
).map((def) => def.key);

/** Is this string one of the nine identity keys? Guards the action against a forged key name. */
export function isProfileKey(value: string): value is ProfileKey {
  return (PROFILE_KEY_NAMES as readonly string[]).includes(value);
}

/**
 * The go-live summary the screen renders: how many required details are still missing, and a plain
 * sentence ("3 of 4 details needed before the site can go live."). `values` are the current stored
 * values; a required key is "present" when it is a non-empty value.
 */
export type GoLiveSummary = {
  readonly requiredTotal: number;
  readonly requiredPresent: number;
  readonly missing: readonly ProfileKey[];
  readonly ready: boolean;
  readonly sentence: string;
};

export function goLiveSummary(values: Partial<Record<ProfileKey, unknown>>): GoLiveSummary {
  const missing = REQUIRED_PROFILE_KEYS.filter((key) => {
    const value = values[key];
    if (value === null || value === undefined) return true;
    if (typeof value === 'string') return value.trim() === '';
    if (typeof value === 'object') return Object.values(value).every((part) => part == null);
    return false;
  });
  const requiredTotal = REQUIRED_PROFILE_KEYS.length;
  const requiredPresent = requiredTotal - missing.length;
  const ready = missing.length === 0;
  const sentence = ready
    ? 'All the details needed to go live are filled in.'
    : `${String(requiredPresent)} of ${String(requiredTotal)} details filled in — ${String(
        missing.length,
      )} still needed before the site can go live.`;
  return { requiredTotal, requiredPresent, missing, ready, sentence };
}
