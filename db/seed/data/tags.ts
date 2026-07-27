import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import type { TagType } from '../../schema/enums';
import { tag } from '../../schema/taxonomy';
import { seedId } from '../ids';

/**
 * The whole closed Tag vocabulary — AMENDMENT-02 §3 (paintings-first), verbatim, nothing
 * invented: 9 material + 8 technique + 10 colour-family + 7 room + 7 occasion
 * + 5 size-class + 6 price-band + 5 availability-type + 5 care = 62 rows. The amendment
 * supersedes canon §4.2 as seed truth; the nine `tag_type` enum values are FIXED (DM-09) —
 * the vocabulary repurposes them for a painting gallery.
 *
 * `care:not-suitable-under-3` is WITHDRAWN as a hand-set tag and is deliberately absent:
 * the under-3 warning is DERIVED from `ageSuitabilityMonths < 36 OR hasLoosePartsDeclaration`
 * (canon §4.5 TSG-03; the facts live on the 1:1 ProductToySafety table since phase 35a) — the
 * rule survives, dormant, with no `toys` rows at launch.
 *
 * `price-band` and `availability-type` rows are derived, never hand-set (AMENDMENT-02 §3),
 * so they carry `isDerived = true`; every other row is `false`. This phase seeds the
 * vocabulary ONLY — no ProductTag rows exist until 06b attaches and derives them.
 *
 * Where the amendment prints a UI label it is used verbatim. Non-ASCII glyphs (the rupee
 * sign, the en dash, the e-acute in Giclée) are LITERAL UTF-8 in this file — editors and
 * bash heredocs can silently mangle them (repo trap #5): verify the bytes after touching
 * any label line.
 */

type SeedTag = {
  readonly type: TagType;
  readonly slug: string;
  readonly label: string;
};

const MATERIAL: readonly SeedTag[] = [
  { type: 'material', slug: 'natural-pigment', label: 'Natural pigment' },
  { type: 'material', slug: 'poster-colour', label: 'Poster colour' },
  { type: 'material', slug: 'acrylic-paint', label: 'Acrylic paint' },
  { type: 'material', slug: 'ink', label: 'Ink' },
  { type: 'material', slug: 'handmade-paper', label: 'Handmade paper' },
  { type: 'material', slug: 'canvas', label: 'Canvas' },
  { type: 'material', slug: 'cotton-cloth', label: 'Cotton cloth' },
  { type: 'material', slug: 'silk', label: 'Silk' },
  { type: 'material', slug: 'archival-print-paper', label: 'Archival print paper' },
];

// Kachni/Bharni/Godna are Mithila styles, dot-and-dash is Gond's signature infill, kalam
// pen work and natural dyeing are Kalamkari's — the per-tradition techniques are the
// gallery's filter language. `giclee-print` marks a LIMITED_STOCK edition run (06b).
const TECHNIQUE: readonly SeedTag[] = [
  { type: 'technique', slug: 'hand-painted', label: 'Hand-painted' },
  { type: 'technique', slug: 'kachni-line-work', label: 'Kachni (fine line)' },
  { type: 'technique', slug: 'bharni-colour-fill', label: 'Bharni (colour fill)' },
  { type: 'technique', slug: 'godna-dot-work', label: 'Godna (dot work)' },
  { type: 'technique', slug: 'gond-dot-and-dash', label: 'Dot-and-dash infill' },
  { type: 'technique', slug: 'kalam-pen-work', label: 'Kalam pen work' },
  { type: 'technique', slug: 'natural-dyeing', label: 'Natural dyeing' },
  { type: 'technique', slug: 'giclee-print', label: 'Giclée print' },
];

const COLOUR_FAMILY: readonly SeedTag[] = [
  { type: 'colour-family', slug: 'ivory', label: 'Ivory' },
  { type: 'colour-family', slug: 'ochre', label: 'Ochre' },
  { type: 'colour-family', slug: 'terracotta', label: 'Terracotta' },
  { type: 'colour-family', slug: 'vermilion', label: 'Vermilion' },
  { type: 'colour-family', slug: 'indigo', label: 'Indigo' },
  { type: 'colour-family', slug: 'forest-green', label: 'Forest green' },
  { type: 'colour-family', slug: 'mustard', label: 'Mustard' },
  { type: 'colour-family', slug: 'charcoal', label: 'Charcoal' },
  { type: 'colour-family', slug: 'monochrome', label: 'Monochrome' },
  { type: 'colour-family', slug: 'multicolour', label: 'Multicolour' },
];

const ROOM: readonly SeedTag[] = [
  { type: 'room', slug: 'living-room', label: 'Living room' },
  { type: 'room', slug: 'bedroom', label: 'Bedroom' },
  { type: 'room', slug: 'hallway', label: 'Hallway' },
  { type: 'room', slug: 'study', label: 'Study' },
  { type: 'room', slug: 'kitchen-dining', label: 'Kitchen & dining' },
  { type: 'room', slug: 'pooja-room', label: 'Pooja room' },
  { type: 'room', slug: 'office-reception', label: 'Office & reception' },
];

const OCCASION: readonly SeedTag[] = [
  { type: 'occasion', slug: 'housewarming', label: 'Housewarming' },
  { type: 'occasion', slug: 'wedding', label: 'Wedding' },
  { type: 'occasion', slug: 'diwali', label: 'Diwali' },
  { type: 'occasion', slug: 'anniversary', label: 'Anniversary' },
  { type: 'occasion', slug: 'birthday', label: 'Birthday' },
  { type: 'occasion', slug: 'corporate-gifting', label: 'Corporate gifting' },
  { type: 'occasion', slug: 'just-because', label: 'Just because' },
];

// Unchanged from canon §4.2 (AMENDMENT-02 §3): boundaries by longest side.
const SIZE_CLASS: readonly SeedTag[] = [
  { type: 'size-class', slug: 'mini', label: 'Mini (under 20 cm)' },
  { type: 'size-class', slug: 'small', label: 'Small (20–40 cm)' },
  { type: 'size-class', slug: 'medium', label: 'Medium (40–80 cm)' },
  { type: 'size-class', slug: 'large', label: 'Large (80–120 cm)' },
  { type: 'size-class', slug: 'statement', label: 'Statement (over 120 cm)' },
];

// INR bands re-cut for the folk-art spread (AMENDMENT-02 §3), derived from the INR
// VariantPrice row — 06b derives. Non-INR band boundaries remain OQ-02(a).
const PRICE_BAND: readonly SeedTag[] = [
  { type: 'price-band', slug: 'under-3000', label: 'Under ₹3,000' },
  { type: 'price-band', slug: '3000-7500', label: '₹3,000–7,500' },
  { type: 'price-band', slug: '7500-15000', label: '₹7,500–15,000' },
  { type: 'price-band', slug: '15000-30000', label: '₹15,000–30,000' },
  { type: 'price-band', slug: '30000-60000', label: '₹30,000–60,000' },
  { type: 'price-band', slug: 'above-60000', label: 'Above ₹60,000' },
];

// Mirrors the five AvailabilityType enum values (canon §5) — derived, never hand-set.
const AVAILABILITY_TYPE: readonly SeedTag[] = [
  { type: 'availability-type', slug: 'one-of-a-kind', label: 'One of a kind' },
  { type: 'availability-type', slug: 'limited-stock', label: 'Limited stock' },
  { type: 'availability-type', slug: 'made-to-order', label: 'Made to order' },
  { type: 'availability-type', slug: 'pre-order', label: 'Pre-order' },
  { type: 'availability-type', slug: 'sold-archived', label: 'Sold (archive)' },
];

// Five rows, not six: `not-suitable-under-3` is withdrawn (canon §4.5 TSG-03).
const CARE: readonly SeedTag[] = [
  { type: 'care', slug: 'keep-out-of-direct-sun', label: 'Keep out of direct sun' },
  { type: 'care', slug: 'dust-gently', label: 'Dust gently' },
  { type: 'care', slug: 'avoid-damp-walls', label: 'Avoid damp walls' },
  { type: 'care', slug: 'frame-under-glass', label: 'Frame under glass' },
  { type: 'care', slug: 'roll-do-not-fold', label: 'Roll, do not fold' },
];

export const SEED_TAGS: readonly SeedTag[] = [
  ...MATERIAL,
  ...TECHNIQUE,
  ...COLOUR_FAMILY,
  ...ROOM,
  ...OCCASION,
  ...SIZE_CLASS,
  ...PRICE_BAND,
  ...AVAILABILITY_TYPE,
  ...CARE,
];

/** The two derived types (AMENDMENT-02 §3). Everything else is hand-set by the owner. */
export const DERIVED_TAG_TYPES: readonly TagType[] = ['price-band', 'availability-type'];

/** The deterministic id of a seeded Tag, by its `type:slug` name. 06b attaches ProductTags. */
export const seedTagId = (type: TagType, slug: string): string => seedId('tag', `${type}:${slug}`);

/** Plant (or re-affirm) the 62 Tag rows. Idempotent upsert on the deterministic id. */
export async function seedTags(tx: Tx): Promise<void> {
  await tx
    .insert(tag)
    .values(
      SEED_TAGS.map((row) => ({
        id: seedTagId(row.type, row.slug),
        type: row.type,
        slug: row.slug,
        label: row.label,
        isDerived: DERIVED_TAG_TYPES.includes(row.type),
      })),
    )
    .onConflictDoUpdate({
      target: tag.id,
      set: {
        type: sql`excluded."type"`,
        slug: sql`excluded."slug"`,
        label: sql`excluded."label"`,
        isDerived: sql`excluded."isDerived"`,
      },
    });
}
