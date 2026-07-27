import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { media } from '../../schema/media';
import { setting } from '../../schema/ops';
import { seedId } from '../ids';

/**
 * Phase 10a §2.2/§2.7 — the maker-module fixtures: the artisan `Setting` keys and the one
 * portrait `Media` row `getArtisanCard()` (db/repositories/artisan.ts) reads. Sanity is
 * phase 12's; until it lands these Settings ARE the artisan record.
 *
 * [ASSUMPTION, flagged in the 10a report]: the five keys are not in FR-ADMIN-021's
 * Setting list. `artisanPortraitMediaId` exists because `media_owner_type` has no ARTISAN
 * value and an enum change is a migration this phase must not write; the portrait row is
 * parked under `ownerType: 'JOURNAL'` (the studio story is editorial content, phase 12's
 * home) with a deterministic ownerId. Phase 12 replaces both with the Sanity ARTISAN doc.
 *
 * Values are the PRD §7.15 / §12.2.1 sample copy — placeholder-realistic, owner-editable;
 * the Aarti persona name stands until kickoff (D3; the real artist is recorded in
 * AMENDMENT-02's preamble). The upsert never touches the soft-delete trio (the 06a
 * posture): a soft-deleted key stays deleted across re-seeds.
 */

export const ARTISAN_PORTRAIT_MEDIA_ID = seedId('media', 'journal:the-studio:portrait');

export const ARTISAN_SETTINGS: readonly { key: string; valueJson: unknown }[] = [
  { key: 'artisanName', valueJson: 'Aarti' },
  { key: 'studioTown', valueJson: 'Kangra Valley, Himachal Pradesh' },
  { key: 'artisanYearsPractising', valueJson: 14 },
  {
    key: 'artisanOneLine',
    valueJson:
      "I make everything here myself, in a room with a north window, and I photograph it on the day it's finished.",
  },
  { key: 'artisanPortraitMediaId', valueJson: ARTISAN_PORTRAIT_MEDIA_ID },
  // Phase 14d: the maker's Instagram handle — read by `/studio` for the Person JSON-LD `sameAs`
  // (E-1, §5.1.16 SEO). A bare handle (no `@`, no URL); the storefront builds the profile URL.
  // Placeholder-realistic seed data for the placeholder brand (D3 — a literal handle is allowed
  // in seed data only), owner-editable in one Setting row with no deploy (NN-07).
  { key: 'instagramHandle', valueJson: 'loomandochre' },
];

/**
 * Phase 34g — the Brand and Business `Setting` rows. Since phase 01 the shop name lived in a
 * deploy-time brand env var; 34g moves it (and the tagline, legal entity, business address and tax
 * id) into owner-editable `Setting` rows (NN-07, the D3 correction).
 *
 * Every value is a PLACEHOLDER, plausible on the page and OBVIOUSLY fake on inspection — the same
 * standard the artisan identity above meets. The owner replaces them through Console → Settings →
 * Studio profile at kickoff. **None of these is a real company registration, address or GSTIN.**
 * `brandName` matches `BRAND_NAME_FALLBACK` in `db/repositories/settings.ts`, so a fresh database
 * and a wiped `brandName` row render the same name.
 */
export const BRAND_BUSINESS_SETTINGS: readonly { key: string; valueJson: unknown }[] = [
  { key: 'brandName', valueJson: 'Loom & Ochre' },
  { key: 'brandTagline', valueJson: 'Folk painting, made one at a time' },
  { key: 'legalEntityName', valueJson: 'Loom & Ochre Studio (sole proprietorship)' },
  // A realistic multi-line Indian address, stored verbatim (newlines preserved). Plainly a
  // placeholder — no such premises exists; the owner overwrites it before go-live.
  {
    key: 'businessAddress',
    valueJson: 'Loom & Ochre Studio\nHouse 12, Dharamkot Road\nMcLeod Ganj\nKangra, Himachal Pradesh 176219\nIndia',
  },
  // A syntactically-shaped GSTIN (2-digit state + the canonical dummy PAN ABCDE1234F + entity/Z/check).
  // It is deliberately the textbook placeholder PAN — obviously not a real registration.
  { key: 'taxId', valueJson: '02ABCDE1234F1Z5' },
];

export async function seedArtisan(tx: Tx): Promise<void> {
  // The portrait: a real photograph of the maker in the studio (NN-10 — never stock,
  // never "artisan hands"). Alt text is human-written, unique, and not her name alone.
  await tx
    .insert(media)
    .values({
      id: ARTISAN_PORTRAIT_MEDIA_ID,
      cloudinaryPublicId: 'loom-and-ochre/seed/artisan/portrait',
      ownerType: 'JOURNAL',
      ownerId: seedId('journal', 'the-studio'),
      role: 'HERO',
      altText: 'The painter at her work table by the north window, mixing ochre in a steel bowl.',
      width: 960,
      height: 960,
      dominantHex: null,
      zoomAssetPublicId: null,
      position: 0,
      isVideo: false,
      videoDurationSec: null,
    })
    .onConflictDoUpdate({
      target: media.id,
      set: {
        cloudinaryPublicId: sql`excluded."cloudinaryPublicId"`,
        ownerType: sql`excluded."ownerType"`,
        ownerId: sql`excluded."ownerId"`,
        role: sql`excluded."role"`,
        altText: sql`excluded."altText"`,
        width: sql`excluded."width"`,
        height: sql`excluded."height"`,
        dominantHex: sql`excluded."dominantHex"`,
        zoomAssetPublicId: sql`excluded."zoomAssetPublicId"`,
        position: sql`excluded."position"`,
        isVideo: sql`excluded."isVideo"`,
        videoDurationSec: sql`excluded."videoDurationSec"`,
      },
    });

  await tx
    .insert(setting)
    .values(
      [...ARTISAN_SETTINGS, ...BRAND_BUSINESS_SETTINGS].map((row) => ({
        id: seedId('setting', row.key),
        key: row.key,
        valueJson: row.valueJson,
        scope: 'GLOBAL' as const,
        updatedBy: null,
      })),
    )
    .onConflictDoUpdate({
      // uq_setting_key_scope — migration 0009's rows keep their gen_random_uuid ids; ours
      // are deterministic. Only the VALUE is re-affirmed (never the soft-delete trio).
      target: [setting.key, setting.scope],
      set: { valueJson: sql`excluded."valueJson"` },
    });
}
