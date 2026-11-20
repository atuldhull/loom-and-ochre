import { sql } from 'drizzle-orm';

import type { StudioProfileValues, StudioPostalAddressValue } from '@repo/core/settings';

import { db } from '../client';

/**
 * The GLOBAL `Setting` read for the storefront content routes (phase 12D §2.4/§2.5).
 *
 * `Setting` is a key/value table (`key`, `valueJson`, `scope`) — NOT a table of columns
 * (phase 12D §1.2). Every value here is read at RENDER, by key, from the row with
 * `scope = 'GLOBAL'` and `deletedAt IS NULL`, so filling in or editing a row flips the page
 * with no deploy (NN-07). A tunable an owner might change belongs in `Setting`, never an env
 * var (canon NN-07).
 *
 * Reads only — this file writes nothing. The PDP reads the same rows through `pdp-repo.ts`;
 * both hit the one `Setting` table, so the number the policy page quotes and the number the
 * PDP quotes come from the same source (AC 8).
 */

type Executor = Pick<typeof db, 'execute'>;

type ValueRow = { value: unknown };

/** The EU responsible person (GPSR / OQ-04), when the studio has actually named one. */
export type EuResponsiblePerson = { readonly name: string; readonly address: string };

async function readGlobalValue(database: Executor, key: string): Promise<unknown> {
  const result = await database.execute(sql`
    SELECT s."valueJson" AS "value"
    FROM "Setting" s
    WHERE s."scope" = 'GLOBAL' AND s."key" = ${key} AND s."deletedAt" IS NULL
    LIMIT 1
  `);
  const rows = result.rows as ValueRow[];
  return rows.length === 0 ? undefined : rows[0]?.value;
}

/**
 * Several GLOBAL values in ONE statement (phase 14f). The contact page renders its `Setting`s
 * together and the acknowledgement email quotes the SLA line the page published — reading them
 * one key at a time would be six chances to observe six different instants.
 */
async function readGlobalValues(
  database: Executor,
  keys: readonly string[],
): Promise<Map<string, unknown>> {
  const result = await database.execute(sql`
    SELECT s."key" AS "key", s."valueJson" AS "value"
    FROM "Setting" s
    WHERE s."scope" = 'GLOBAL'
      AND s."key" IN (${sql.join(
        keys.map((key) => sql`${key}`),
        sql`, `,
      )})
      AND s."deletedAt" IS NULL
  `);
  const rows = result.rows as { key: string; value: unknown }[];
  return new Map(rows.map((row) => [row.key, row.value]));
}

/** A trimmed non-empty string from an unknown jsonb field, or `null`. */
function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * The studio's published postal address (§5.1.24 section 4, §17.11.8 `address`). Structured, not
 * a blob of text, because the same value renders as an `<address>` AND as a `PostalAddress` node
 * — SD-B demands they agree, and they cannot disagree if there is one source.
 *
 * Every part is OPTIONAL: §17.11.8 is explicit that a maker working from home publishes the city
 * and state and no street line if she chooses, and the page renders exactly what is there.
 */
export type StudioPostalAddress = {
  readonly streetAddress: string | null;
  readonly addressLocality: string | null;
  readonly addressRegion: string | null;
  readonly postalCode: string | null;
  readonly addressCountry: string | null;
};

/**
 * Everything `/pages/contact` and `enquiry.create` need from `Setting`, read in ONE statement
 * (phase 14f §2B.1/§2B.4, NN-07).
 *
 * ONE read, not six: the page renders these together and the acknowledgement email quotes the
 * same SLA line the page published, so a per-key round trip would be six chances for them to be
 * read at different instants. Every field is nullable and EVERY absence is honest — a missing
 * row simply omits that handoff (AC 14). There is no literal fallback anywhere in this type.
 */
export type ContactSettings = {
  /** `Setting.enquirySlaLine` — the promise. FLOW-12.6: it MUST be changeable with no deploy. */
  readonly enquirySlaLine: string | null;
  /** `Setting.studioHoursLine` — the hours and the honest caveat, in IST. */
  readonly studioHoursLine: string | null;
  /** `Setting.studioEmail` — the address the page publishes AND the studio notification goes to. */
  readonly studioEmail: string | null;
  /** `Setting.whatsappNumber` — digits only, no `+`, no spaces: `wa.me` wants exactly that. */
  readonly whatsappNumber: string | null;
  /** `Setting.instagramHandle` — a bare handle; the caller builds the profile URL. */
  readonly instagramHandle: string | null;
  /** `Setting.studioPostalAddress` — structured, or null when the studio publishes none. */
  readonly studioPostalAddress: StudioPostalAddress | null;
  /** `Setting.studioLanguages` — BCP-47 tags for the JSON-LD `contactPoint`. Empty ⇒ omitted. */
  readonly studioLanguages: readonly string[];
};

/**
 * The fourteen keys the Studio Profile screen edits — 34f's nine identity keys plus 34g's Brand and
 * Business groups. Named here so the reader and the seed cannot drift; the labels/help/schemas live
 * in `@repo/core/settings` (Console copy, kept out of the storefront bundle — this file imports only
 * the erased TYPES from there). MUST match `PROFILE_KEY_NAMES` in the registry.
 */
export const STUDIO_PROFILE_KEYS = [
  'brandName',
  'brandTagline',
  'legalEntityName',
  'businessAddress',
  'taxId',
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

export type StudioProfileKey = (typeof STUDIO_PROFILE_KEYS)[number];

/** The keys a required-for-go-live value must exist for; a missing one makes `studioProfile()` throw. */
const REQUIRED_STUDIO_PROFILE_KEYS: readonly StudioProfileKey[] = [
  'brandName',
  'legalEntityName',
  'businessAddress',
  'artisanName',
  'studioTown',
  'artisanOneLine',
  'studioEmail',
  'studioPostalAddress',
];

/**
 * The seeded example the site falls back to when `Setting.brandName` is somehow absent (34g / NN-07).
 * `brandName()` is REQUIRED with a fallback: an absent row must degrade to this rather than render an
 * empty `<title>` or a nameless JSON-LD `Organization`. It is the SAME value `db/seed` plants, so a
 * fresh database and a wiped `brandName` row render identically. This is the one brand LITERAL left
 * in the codebase, and it lives here — a fallback, never a hard-coded surface (D3, NN-07).
 */
export const BRAND_NAME_FALLBACK = 'PREETISINGHARTS';

/**
 * The current profile as the Console needs it: every value (null when absent, soft-deleted or
 * malformed), the aggregate optimistic-concurrency `version`, and which required keys are still
 * missing. LENIENT — it never throws, so the editor loads even a half-filled profile (§2.4: do not
 * block editing a partial profile).
 */
export type StudioProfileDraft = {
  readonly values: {
    readonly [K in StudioProfileKey]: K extends 'studioPostalAddress'
      ? StudioPostalAddressValue | null
      : K extends 'artisanYearsPractising'
        ? number | null
        : string | null;
  };
  /** Sum of the present rows' `version`s — the one number the form echoes back as `expectedVersion`. */
  readonly version: number;
  /** Required keys with no present value; drives the go-live summary and `studioProfile()`'s throw. */
  readonly missingRequired: readonly StudioProfileKey[];
};

export interface SettingsRepository {
  /**
   * `Setting.returnWindowDays` (phase 5 seeded 14). `null` when the row is missing — the
   * caller then OMITS the `MerchantReturnPolicy` block rather than guessing a number the
   * studio has not promised (phase 12D §2.5, AC 8), and reports the outage.
   */
  getReturnWindowDays(): Promise<number | null>;

  /**
   * `Setting.euResponsiblePerson` (OQ-04). "Present" means the row exists AND its `valueJson`
   * yields a non-empty `name` AND a non-empty `address` (phase 12D §2.6). Anything else — row
   * missing, `null`, `{}`, empty strings — is ABSENT and this returns `null`. Phase 5 seeded
   * the row with JSON `null` (a BLOCKED OQ-04 field), so `null` is what renders today, and
   * that is correct (branch (b)).
   */
  getEuResponsiblePerson(): Promise<EuResponsiblePerson | null>;

  /**
   * `Setting.artisanName` (NN-07) — the Journal Post byline reads it at render (phase 14b §2), so
   * the maker's name is NEVER a literal in code and editing one `Setting` row renames the byline
   * with no deploy. `null` when the row is missing or empty; the caller then shows a neutral,
   * honest byline ("The studio") that still links to `/studio`, rather than inventing a name.
   * Phase 10a seeded this row ("Aarti"); phase 12 re-points it at the Sanity ARTISAN doc.
   */
  getArtisanName(): Promise<string | null>;

  /**
   * `Setting.studioTown` (NN-07) — the `/studio` sub-line ("Painter and knitter · {town} ·
   * practising since {year}") reads it at render, so the town is NEVER a literal in code (D3,
   * NN-07). `null` when the row is missing or empty; the caller then OMITS the town segment
   * rather than inventing one. Phase 10a seeded this row ("Kangra Valley, Himachal Pradesh").
   */
  getStudioTown(): Promise<string | null>;

  /**
   * `Setting.instagramHandle` (§5.1.16 SEO) — the maker's Instagram handle, feeding the Person
   * JSON-LD `sameAs` (E-1). `null` when the row is missing or empty; the caller then OMITS the
   * Instagram entry from `sameAs` rather than inventing a profile. Stored as a bare handle (no
   * `@`, no URL); the caller builds the profile URL.
   */
  getInstagramHandle(): Promise<string | null>;

  /**
   * Phase 14f — every `Setting` the contact page and `enquiry.create` read, in ONE statement.
   * A missing row is `null` and the caller OMITS that handoff; it never falls back to a literal
   * and never invents an address (AC 14, NN-07).
   */
  getContactSettings(): Promise<ContactSettings>;

  /**
   * Phase 34g — the shop's name (`Setting.brandName`): the wordmark, EVERY page title, every
   * JSON-LD `Organization`/`WebSite` name and the enquiry emails. REQUIRED WITH A FALLBACK: this is
   * the ONE brand read that must never return empty, because an empty value blanks the `<title>` and
   * names the JSON-LD node after nothing. It NEVER throws — a read failure or an absent/empty row
   * both degrade to `BRAND_NAME_FALLBACK` (the seeded example), so the site always has a name.
   */
  brandName(): Promise<string>;

  /**
   * Phase 34g — the tagline under the wordmark and the home page's meta-description fallback.
   * `null` when the row is absent or empty; the caller then shows no tagline (never a literal).
   */
  brandTagline(): Promise<string | null>;

  /**
   * Phase 34g — the registered business name that legally binds the terms/privacy/GPSR pages.
   * `null` when absent; the legal page then shows no registered name rather than inventing one.
   */
  legalEntityName(): Promise<string | null>;

  /** Phase 34g — the registered business address (multi-line, verbatim) for the legal pages. */
  businessAddress(): Promise<string | null>;

  /** Phase 34g — the GSTIN / tax registration for the legal pages and, later, invoices. */
  taxId(): Promise<string | null>;

  /**
   * Phase 34f — the nine identity `Setting` rows the Studio Profile screen edits, read in ONE
   * statement with their `version`s. LENIENT: every value is `null` when its row is absent,
   * soft-deleted or malformed, and it never throws. The Console loads the editor from this.
   */
  readStudioProfile(): Promise<StudioProfileDraft>;

  /**
   * Phase 34f — the STRICT read: the fully-typed profile with every required value present. A
   * required key that is missing throws `SETTING_MISSING` (the 5a/pdp-repo convention: a loud
   * failure with a token, never a silent literal fallback — NN-07). Optional keys stay `null`.
   */
  studioProfile(): Promise<StudioProfileValues>;
}

/** `Setting.instagramHandle` may be stored as `@handle` or as a pasted URL — normalise to bare. */
function normaliseInstagramHandle(value: unknown): string | null {
  const raw = nonEmptyString(value);
  if (raw === null) return null;
  const handle = raw
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .replace(/\/+$/, '')
    .trim();
  return handle === '' ? null : handle;
}

/**
 * `wa.me/{number}` takes digits only — no `+`, no spaces, no dashes. A row stored as
 * `+91 98765 43210` is normalised here rather than being rejected: NN-07 means Aarti types the
 * number the way she knows it, and the code copes.
 */
function normaliseWhatsappNumber(value: unknown): string | null {
  const raw = nonEmptyString(value);
  if (raw === null) return null;
  const digits = raw.replace(/[^\d]/g, '');
  // Fewer than eight digits is not a dialable international number — treated as ABSENT rather
  // than rendered as a link that goes nowhere (AC 14: omit, never a half-true handoff).
  return digits.length >= 8 ? digits : null;
}

/** The structured postal address, or `null` when no part of it is published. */
function readPostalAddress(value: unknown): StudioPostalAddress | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const address: StudioPostalAddress = {
    streetAddress: nonEmptyString(record['streetAddress']),
    addressLocality: nonEmptyString(record['addressLocality']),
    addressRegion: nonEmptyString(record['addressRegion']),
    postalCode: nonEmptyString(record['postalCode']),
    addressCountry: nonEmptyString(record['addressCountry']),
  };
  const published = Object.values(address).some((part) => part !== null);
  return published ? address : null;
}

/** BCP-47 tags from a JSON array of strings. Anything else is an empty list, never a guess. */
function readLanguages(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => nonEmptyString(entry))
    .filter((entry): entry is string => entry !== null);
}

export function createSettingsRepository(database: Executor = db): SettingsRepository {
  return {
    async getReturnWindowDays(): Promise<number | null> {
      const value = await readGlobalValue(database, 'returnWindowDays');
      // The seed stores this as a JSON number; a non-number (or a missing row) is treated as
      // absent — the caller omits the machine-readable window rather than inventing one.
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    },

    async getEuResponsiblePerson(): Promise<EuResponsiblePerson | null> {
      const value = await readGlobalValue(database, 'euResponsiblePerson');
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
      const record = value as Record<string, unknown>;
      const name = nonEmptyString(record['name']);
      const address = nonEmptyString(record['address']);
      // BOTH a real name AND a real address, or the studio has not named a representative.
      if (name === null || address === null) return null;
      return { name, address };
    },

    async getArtisanName(): Promise<string | null> {
      const value = await readGlobalValue(database, 'artisanName');
      return nonEmptyString(value);
    },

    async getStudioTown(): Promise<string | null> {
      const value = await readGlobalValue(database, 'studioTown');
      return nonEmptyString(value);
    },

    async getInstagramHandle(): Promise<string | null> {
      const value = await readGlobalValue(database, 'instagramHandle');
      // A stored `@handle` or a pasted URL is normalised to the bare handle so the caller can
      // build one canonical profile URL (never a double `@`, never a half-URL).
      return normaliseInstagramHandle(value);
    },

    async getContactSettings(): Promise<ContactSettings> {
      const values = await readGlobalValues(database, CONTACT_SETTING_KEYS);
      return {
        enquirySlaLine: nonEmptyString(values.get('enquirySlaLine')),
        studioHoursLine: nonEmptyString(values.get('studioHoursLine')),
        studioEmail: nonEmptyString(values.get('studioEmail')),
        whatsappNumber: normaliseWhatsappNumber(values.get('whatsappNumber')),
        instagramHandle: normaliseInstagramHandle(values.get('instagramHandle')),
        studioPostalAddress: readPostalAddress(values.get('studioPostalAddress')),
        studioLanguages: readLanguages(values.get('studioLanguages')),
      };
    },

    async brandName(): Promise<string> {
      // REQUIRED-with-fallback (34g): never empty, never a throw. A dead database or an absent/empty
      // row both degrade to the seeded example, so the wordmark, every `<title>` and every JSON-LD
      // name always have a value — the whole point of NN-07 is that the site does not blank itself.
      try {
        const value = await readGlobalValue(database, 'brandName');
        return nonEmptyString(value) ?? BRAND_NAME_FALLBACK;
      } catch {
        return BRAND_NAME_FALLBACK;
      }
    },

    async brandTagline(): Promise<string | null> {
      return nonEmptyString(await readGlobalValue(database, 'brandTagline'));
    },

    async legalEntityName(): Promise<string | null> {
      return nonEmptyString(await readGlobalValue(database, 'legalEntityName'));
    },

    async businessAddress(): Promise<string | null> {
      return nonEmptyString(await readGlobalValue(database, 'businessAddress'));
    },

    async taxId(): Promise<string | null> {
      return nonEmptyString(await readGlobalValue(database, 'taxId'));
    },

    async readStudioProfile(): Promise<StudioProfileDraft> {
      const rows = await readGlobalRowsWithVersion(database, STUDIO_PROFILE_KEYS);
      return buildStudioProfileDraft(rows);
    },

    async studioProfile(): Promise<StudioProfileValues> {
      const draft = buildStudioProfileDraft(
        await readGlobalRowsWithVersion(database, STUDIO_PROFILE_KEYS),
      );
      if (draft.missingRequired.length > 0) {
        // The 5a nextHumanCode posture: a required identity row is a loud failure with a token,
        // never a silent literal fallback (NN-07). Optional keys stay null; only required ones throw.
        throw new Error(
          `SETTING_MISSING: the studio profile is incomplete — ${draft.missingRequired.join(', ')}.`,
        );
      }
      return {
        brandName: draft.values.brandName ?? BRAND_NAME_FALLBACK,
        brandTagline: draft.values.brandTagline,
        legalEntityName: draft.values.legalEntityName,
        businessAddress: draft.values.businessAddress,
        taxId: draft.values.taxId,
        artisanName: draft.values.artisanName ?? '',
        studioTown: draft.values.studioTown ?? '',
        artisanOneLine: draft.values.artisanOneLine ?? '',
        artisanYearsPractising: draft.values.artisanYearsPractising,
        artisanPortraitMediaId: draft.values.artisanPortraitMediaId,
        studioEmail: draft.values.studioEmail ?? '',
        whatsappNumber: draft.values.whatsappNumber,
        instagramHandle: draft.values.instagramHandle,
        studioPostalAddress: draft.values.studioPostalAddress,
      };
    },
  };
}

/** One GLOBAL, non-soft-deleted row's raw value and its optimistic-concurrency version. */
type ValueVersionRow = { key: string; value: unknown; version: number };

/**
 * Read several GLOBAL keys' `valueJson` AND `version` in ONE statement (phase 34f). The version is
 * the aggregate optimistic-concurrency signal the Studio Profile form echoes back; reading it here,
 * beside the value, means the form and the write see one snapshot.
 */
async function readGlobalRowsWithVersion(
  database: Executor,
  keys: readonly string[],
): Promise<Map<string, ValueVersionRow>> {
  const result = await database.execute(sql`
    SELECT s."key" AS "key", s."valueJson" AS "value", s."version" AS "version"
    FROM "Setting" s
    WHERE s."scope" = 'GLOBAL'
      AND s."key" IN (${sql.join(
        keys.map((key) => sql`${key}`),
        sql`, `,
      )})
      AND s."deletedAt" IS NULL
  `);
  const rows = result.rows as { key: string; value: unknown; version: number | string }[];
  return new Map(
    rows.map((row) => [
      row.key,
      {
        key: row.key,
        value: row.value,
        version: typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
      },
    ]),
  );
}

/** A positive integer from an unknown jsonb field, or `null`. */
function positiveIntOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Shape the raw rows into the lenient `StudioProfileDraft`: coerce each value to its display type
 * (the same structural coercions the storefront readers use — never strict registry validation, so
 * a legacy-shaped value like a `+`-less WhatsApp number still shows in the editor), sum the present
 * rows' versions, and list the required keys with no present value.
 */
function buildStudioProfileDraft(rows: Map<string, ValueVersionRow>): StudioProfileDraft {
  const values = {
    brandName: nonEmptyString(rows.get('brandName')?.value),
    brandTagline: nonEmptyString(rows.get('brandTagline')?.value),
    legalEntityName: nonEmptyString(rows.get('legalEntityName')?.value),
    businessAddress: nonEmptyString(rows.get('businessAddress')?.value),
    taxId: nonEmptyString(rows.get('taxId')?.value),
    artisanName: nonEmptyString(rows.get('artisanName')?.value),
    studioTown: nonEmptyString(rows.get('studioTown')?.value),
    artisanOneLine: nonEmptyString(rows.get('artisanOneLine')?.value),
    artisanYearsPractising: positiveIntOrNull(rows.get('artisanYearsPractising')?.value),
    artisanPortraitMediaId: nonEmptyString(rows.get('artisanPortraitMediaId')?.value),
    studioEmail: nonEmptyString(rows.get('studioEmail')?.value),
    whatsappNumber: nonEmptyString(rows.get('whatsappNumber')?.value),
    instagramHandle: normaliseInstagramHandle(rows.get('instagramHandle')?.value),
    studioPostalAddress: readPostalAddress(rows.get('studioPostalAddress')?.value),
  };

  // The aggregate version: a monotonic sum of the present rows' versions. It only ever increases
  // (a version never decreases), so any concurrent write to ANY of the nine rows moves it — which
  // is exactly what makes a second device's edit surface as the STALE_VERSION conflict dialog.
  let version = 0;
  for (const key of STUDIO_PROFILE_KEYS) {
    const row = rows.get(key);
    if (row !== undefined) version += row.version;
  }

  const missingRequired = REQUIRED_STUDIO_PROFILE_KEYS.filter((key) => {
    const value = values[key];
    if (value === null || value === undefined) return true;
    if (typeof value === 'object') return Object.values(value).every((part) => part == null);
    return false;
  });

  return { values, version, missingRequired };
}

/** The keys `getContactSettings` reads. Named once so the seed and the read cannot drift. */
export const CONTACT_SETTING_KEYS = [
  'enquirySlaLine',
  'studioHoursLine',
  'studioEmail',
  'whatsappNumber',
  'instagramHandle',
  'studioPostalAddress',
  'studioLanguages',
] as const;

/** The default instance on the pooled client — request-path reads (canon §8). */
export const settingsRepository: SettingsRepository = createSettingsRepository();
