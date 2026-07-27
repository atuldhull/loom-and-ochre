import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import type { MediaRole } from '../../schema/enums';
import { media } from '../../schema/media';
import { seedId } from '../ids';
import { SEED_PRODUCTS, seedProductId } from './products';

/**
 * The photography record — phase 06c §2.1/§2.2. Two owner types and no others:
 *
 *   - PRODUCT: the locked 8-shot recipe. All eight roles on six flagship paintings (two
 *     Mithila, two Gond, one Pichwai, one Kalamkari); HERO + TEXTURE_MACRO + REVERSE_EDGES_
 *     SIGNATURE on the five SOLD_ARCHIVED paintings (the archive keeps the front, the
 *     surface and the signed back — Julian's provenance record); HERO + TEXTURE_MACRO on
 *     every other PUBLISHED painting (phase 07's card hover needs the second image).
 *     The DRAFT `kohbar-study-in-red-ochre` gets NOTHING — it is PRD §20.8.4's
 *     "one Product with no photos" publish-refusal fixture, deliberately.
 *   - COLLECTION: six rows, one HERO per launch Collection, inserted BEFORE the
 *     Collections so `Collection.heroMediaId` can reference them (phase-04 FK).
 *
 * Every altText is a real, human-written sentence describing what is in THAT picture for
 * THAT role (NN-03, _context.md §6.5) — never the owner's title, never a pattern-fill.
 * These sentences are the phase's deliverable; nobody is coming back to rewrite them.
 *
 * No PIECE-owned Media (a Piece's own photographs are the Console's job), no video, no
 * real Cloudinary upload — placeholder public ids only.
 */

export type SeedShot = { readonly role: MediaRole; readonly altText: string };

export type SeedProductMedia = {
  readonly productSlug: string;
  /** Position is the array index — contiguous from 0 per owner by construction. */
  readonly shots: readonly SeedShot[];
};

export type SeedCollectionHero = {
  readonly collectionSlug: string;
  readonly altText: string;
  readonly dominantHex: string;
};

export const seedProductMediaId = (productSlug: string, role: MediaRole): string =>
  seedId('media', `product:${productSlug}:${role}`);

export const seedCollectionHeroMediaId = (collectionSlug: string): string =>
  seedId('media', `collection:${collectionSlug}:HERO`);

/** The recipe's canonical shot order — position follows it wherever a role is present. */
const ROLE_ORDER: readonly MediaRole[] = [
  'HERO',
  'IN_ROOM_AT_SCALE',
  'IN_HAND_ON_BODY',
  'TEXTURE_MACRO',
  'REVERSE_EDGES_SIGNATURE',
  'MAKERS_MARK',
  'PROCESS',
  'PACKAGING',
];

/**
 * Placeholder pixel dimensions per role (every <img> needs width/height — CLS). The zoom
 * asset is the separate 2,000–4,000 px file; only its public id is recorded here.
 */
const ROLE_DIMENSIONS: Record<MediaRole, { readonly w: number; readonly h: number }> = {
  HERO: { w: 1600, h: 2000 },
  IN_ROOM_AT_SCALE: { w: 2000, h: 1500 },
  IN_HAND_ON_BODY: { w: 1600, h: 2000 },
  TEXTURE_MACRO: { w: 1800, h: 1800 },
  REVERSE_EDGES_SIGNATURE: { w: 1600, h: 2000 },
  MAKERS_MARK: { w: 1800, h: 1800 },
  PROCESS: { w: 2000, h: 1500 },
  PACKAGING: { w: 2000, h: 1500 },
};

/**
 * Placeholder dominant swatches, keyed by colour-family tag slug. These are DATA — the
 * dominant colour a real Cloudinary analysis would report for the placeholder photograph —
 * not UI tokens; the §5 no-hard-coded-hex rule governs components, not seed rows.
 */
const COLOUR_FAMILY_HEX: Record<string, string> = {
  ivory: '#F1EAD8',
  ochre: '#C98A2D',
  terracotta: '#A9552E',
  vermilion: '#C2402A',
  indigo: '#2C3E66',
  'forest-green': '#3E6B4F',
  mustard: '#C9A227',
  charcoal: '#3A3733',
  monochrome: '#4A4640',
  multicolour: '#8A5A3B',
};

/**
 * The 41 published paintings' shots, in SEED_PRODUCTS order. Six carry the full recipe,
 * the five SOLD_ARCHIVED carry the three archive shots, the rest carry HERO + TEXTURE_MACRO.
 */
export const SEED_PRODUCT_MEDIA: readonly SeedProductMedia[] = [
  // ── madhubani-mithila › mithila-tree-of-life ──────────────────────────────────────────
  {
    // Full recipe 1 of 6 — the Mithila flagship.
    productSlug: 'the-tree-of-life-at-first-light',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Madhubani tree of life filling the sheet, its canopy woven from fine kachni lines in ochre and vermilion inside a double floral border.',
      },
      {
        role: 'IN_ROOM_AT_SCALE',
        altText:
          'The framed tree of life above a cane bench in a whitewashed living room, reaching about two-thirds of the way up the wall.',
      },
      {
        role: 'IN_HAND_ON_BODY',
        altText:
          'Two hands holding the unframed sheet upright at chest height, the paper spanning wider than the holder’s shoulders.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the canopy where black kachni lines cross the grain of the handmade paper and the ochre pools in its hollows.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The back of the sheet, deckled on all four edges, with a pencil signature and title at the lower right and pigment showing faintly through.',
      },
      {
        role: 'MAKERS_MARK',
        altText:
          'The painted studio mark under the lowest branch, three small dots inside a kachni ring.',
      },
      {
        role: 'PROCESS',
        altText:
          'The half-finished tree flat on the studio floor, brushes and shell dishes of ochre and indigo beside the unpainted border.',
      },
      {
        role: 'PACKAGING',
        altText:
          'The sheet wrapped in white acid-free tissue inside a kraft board folder, tied flat with unbleached cotton tape.',
      },
    ],
  },
  {
    productSlug: 'tree-of-life-giclee-no-1',
    shots: [
      {
        role: 'HERO',
        altText:
          'An archival giclée of the tree of life on cotton rag, numbered one of twelve in pencil beneath the double floral border.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the rag paper’s tooth carrying the printed kachni lines, the deckled edge crossing the corner of the frame.',
      },
    ],
  },
  {
    productSlug: 'tree-of-life-giclee-no-7',
    shots: [
      {
        role: 'HERO',
        altText:
          'The tree of life giclée with the pencil number seven of twelve and a signature in the lower margin of the rag sheet.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the lower margin where a faint ink haze from the printing pass shows only at a raking angle.',
      },
    ],
  },
  {
    productSlug: 'tree-of-life-giclee-no-12',
    shots: [
      {
        role: 'HERO',
        altText:
          'The final tree of life giclée, numbered twelve of twelve, its pencil inscription pressed deep into the rag paper.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the pencil numbering where the point bit into the sheet and the graphite catches the light.',
      },
    ],
  },
  {
    productSlug: 'tree-of-life-giclee-print-run',
    shots: [
      {
        role: 'HERO',
        altText:
          'A small unnumbered giclée of the signature tree on cotton rag, the whole canopy held inside a single floral border.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the canopy’s printed dots at thumbnail distance, the rag texture soft beneath the ink.',
      },
    ],
  },
  {
    // SOLD_ARCHIVED — the three archive shots: front, surface, signed back.
    productSlug: 'tree-of-life-giclee-no-3',
    shots: [
      {
        role: 'HERO',
        altText:
          'An archival giclée of the tree of life on cotton rag, the pencil number three of twelve visible in the lower margin.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of a grain of paper dust fixed under the varnish near the printed trunk.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The back of the print sheet, blank except for a small embossed stamp near the deckled left edge.',
      },
    ],
  },

  // ── madhubani-mithila › mithila-kohbar-ritual ─────────────────────────────────────────
  // `kohbar-study-in-red-ochre` is DELIBERATELY ABSENT: the DRAFT gets zero Media rows
  // (the publish-refusal fixture fails on exactly one count — no HERO).
  {
    // Full recipe 2 of 6 — the Kohbar flagship.
    productSlug: 'kohbar-for-a-wedding-morning',
    shots: [
      {
        role: 'HERO',
        altText:
          'A complete Kohbar in natural pigments: the lotus pond at the centre, a bamboo grove to one side, parrots and the sun and moon above.',
      },
      {
        role: 'IN_ROOM_AT_SCALE',
        altText:
          'The Kohbar framed above the head of a low wooden bed, its vermilion pond echoing the red of the folded quilt beneath it.',
      },
      {
        role: 'IN_HAND_ON_BODY',
        altText:
          'The painter holding the sheet open across both arms, the lotus pond sitting level with her chin to show its height.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the pond’s rings, hundreds of fine parallel lampblack strokes over warm handmade paper.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The reverse of the Kohbar sheet with its hand-torn edges, two small peg holes at the top corners and a pencilled title.',
      },
      {
        role: 'MAKERS_MARK',
        altText:
          'The studio’s three-dot mark tucked among the border fish at the lower left of the sheet.',
      },
      {
        role: 'PROCESS',
        altText:
          'The pond outlined but unfilled, a bamboo nib resting in a dish of lampblack at the sheet’s edge.',
      },
      {
        role: 'PACKAGING',
        altText:
          'The wrapped sheet lying flat in tissue inside a board folder, a plain paper band holding it closed.',
      },
    ],
  },
  {
    productSlug: 'kohbar-with-parrots-and-lotus',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Kohbar in poster colour: a parrot pair above the lotus pond, turtles below, and the border closed with a ring of fish.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the darker parrot tail where an overloaded brush left the green a full shade deeper than its pair.',
      },
    ],
  },
  {
    productSlug: 'a-kohbar-painted-to-order',
    shots: [
      {
        role: 'HERO',
        altText:
          'A made-to-order Kohbar sheet in vermilion and ochre, the lotus pond and bamboo grove laid out in their ritual arrangement.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of wet kachni lines drying on handmade paper, the pond’s rings darker where the brush last passed.',
      },
    ],
  },

  // ── madhubani-mithila › mithila-figures-folklore ──────────────────────────────────────
  {
    productSlug: 'fish-bride-procession',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Madhubani procession carrying the fish bride to the river, every figure in strict profile between mustard borders.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the mended lower border where a centimetre-long tear was closed from the back, the repair a shade paler.',
      },
    ],
  },
  {
    productSlug: 'sita-in-the-grove',
    shots: [
      {
        role: 'HERO',
        altText:
          'Sita seated beneath an ashoka canopy built entirely from concentric godna dot rings in ochre and green.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the canopy’s dot rings tightening toward the right, each dot a single press of the brush tip.',
      },
    ],
  },
  {
    productSlug: 'the-village-women-at-the-pond',
    shots: [
      {
        role: 'HERO',
        altText:
          'Five village women in profile around a black pond at dusk, their saris carrying all the colour on the canvas.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of a sari’s edge where a knot in the canvas weave lifts the paint into a small ridge.',
      },
    ],
  },
  {
    // SOLD_ARCHIVED — the three archive shots.
    productSlug: 'raja-salhesh-in-procession',
    shots: [
      {
        role: 'HERO',
        altText:
          'Raja Salhesh riding beneath a fringed umbrella, his procession of drummers drawn in lampblack with vermilion accents.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the umbrella fringe where coarse-ground lampblack leaves a grainy, broken line.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The reverse of the sheet with a pencilled title and year in the lower corner, the paper softly toned by handling.',
      },
    ],
  },

  // ── madhubani-mithila › mithila-small-works ───────────────────────────────────────────
  {
    productSlug: 'sparrow-pair-on-handmade-paper',
    shots: [
      {
        role: 'HERO',
        altText:
          'Two ink sparrows perched on one long kachni line, drawn on a small sheet of unbleached handmade paper.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the smaller sparrow’s eye, two strokes where one was meant, the second sitting just proud of the first.',
      },
    ],
  },
  {
    productSlug: 'little-peacock-in-godna-dots',
    shots: [
      {
        role: 'HERO',
        altText:
          'A pocket-sized peacock built from concentric godna dot rings in indigo and green on handmade paper.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the tail where one dot ring drifts out of round, the drift plain at this distance.',
      },
    ],
  },
  {
    productSlug: 'two-fish-for-good-luck',
    shots: [
      {
        role: 'HERO',
        altText:
          'Two fish nose to tail inside a rope border, painted in vermilion and indigo on a hand-sized sheet.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the lower right corner and its soft vermilion thumb smudge, left where the sheet was lifted too soon.',
      },
    ],
  },
  {
    productSlug: 'marigold-border-study',
    shots: [
      {
        role: 'HERO',
        altText:
          'A marigold border motif repeated eleven times across a small sheet, mustard flower heads on an ochre band.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the final marigold stopping short of the sheet’s torn edge where the paper ran out.',
      },
    ],
  },
  {
    productSlug: 'festival-elephants-giclee-run',
    shots: [
      {
        role: 'HERO',
        altText:
          'A small giclée of festival elephants in procession, howdahs and pennants crowding a mustard ground.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the lead elephant’s blanket where the printed pattern still holds the original’s brush texture.',
      },
    ],
  },
  {
    productSlug: 'a-small-godna-study-to-order',
    shots: [
      {
        role: 'HERO',
        altText:
          'A single godna motif built ring by ring in charcoal and terracotta at the centre of a small sheet.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of dot rings in progress, the outer ring pencilled and only half filled with pigment.',
      },
    ],
  },

  // ── gond › gond-birds-and-beasts ──────────────────────────────────────────────────────
  {
    // Full recipe 3 of 6 — the Gond flagship.
    productSlug: 'peacock-in-the-flame-tree',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Gond peacock with a fanned tail perched in a flowering flame tree, its body filled with ranks of pale dot-and-dash marks on charcoal.',
      },
      {
        role: 'IN_ROOM_AT_SCALE',
        altText:
          'The peacock canvas on a pale wall above a teak sideboard, standing roughly a metre tall over the seated height of the room.',
      },
      {
        role: 'IN_HAND_ON_BODY',
        altText:
          'The stretched canvas held edge-on by two hands, the painting wrapping a few millimetres around the frame’s side face.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the tail feathers where thousands of hand-placed dashes run in parallel ranks, each a brush-width apart.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The back of the stretched canvas: pale cotton, the stretcher frame, and a title and year written in charcoal pencil.',
      },
      {
        role: 'MAKERS_MARK',
        altText:
          'The painter’s dot-ring mark worked into the flame tree’s lowest blossom, easy to miss among the petals.',
      },
      {
        role: 'PROCESS',
        altText:
          'The peacock outlined in white chalk on the dark ground, half the body already carrying its first rank of dashes.',
      },
      {
        role: 'PACKAGING',
        altText:
          'The canvas corner-padded in card and bubble wrap, sliding into a double-walled box marked fragile on every face.',
      },
    ],
  },
  {
    productSlug: 'hornbill-in-the-flame-tree',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Gond hornbill carrying the moon in its beak, perched in a flame tree crowded with mustard blossoms.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the canvas’s left edge where the flame flowers bunch close, their dashes almost touching.',
      },
    ],
  },
  {
    productSlug: 'the-deer-who-drank-the-moon',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Gond deer bent to a black pool, the moon caught in the water between its antlers in ivory and indigo.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the pool where a second coat of ivory deepens the moon’s reflection, the first coat ghosting at its edge.',
      },
    ],
  },
  {
    productSlug: 'a-gond-bird-in-a-fixed-format',
    shots: [
      {
        role: 'HERO',
        altText:
          'A single Gond bird on a thirty by forty sheet, its body carrying alternating rows of dot-and-dash infill in poster colour.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of a wing mid-infill, the dashes laid down in rows a nib-width apart.',
      },
    ],
  },
  {
    productSlug: 'gond-birds-giclee-run',
    shots: [
      {
        role: 'HERO',
        altText:
          'A giclée of nine Gond birds sharing one sheet, each bird filled with a different dot-and-dash rhythm.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view where two printed birds meet beak to tail and their infill patterns change at the boundary.',
      },
    ],
  },

  // ── gond › gond-trees-and-forest ──────────────────────────────────────────────────────
  {
    // Full recipe 4 of 6 — the Gond canvas flagship.
    productSlug: 'the-mahua-tree-at-night',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Gond mahua tree at night, its canopy built from interlocking deer, birds and serpents in mustard and indigo on a charcoal sky.',
      },
      {
        role: 'IN_ROOM_AT_SCALE',
        altText:
          'The night-tree canvas above a linen sofa in lamplight, its mustard animals reading like constellations on the dark wall.',
      },
      {
        role: 'IN_HAND_ON_BODY',
        altText:
          'Two hands steadying the large canvas upright on a work table, its top edge reaching past the holder’s shoulder.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the canopy where a deer’s flank meets a bird’s wing, both filled with alternating dot-and-dash lines.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The reverse of the canvas showing pine stretcher bars, corner keys and a pencilled title along the top rail.',
      },
      {
        role: 'MAKERS_MARK',
        altText:
          'The dot-ring studio mark hidden at the root of the trunk, painted a half-shade lighter than the ground.',
      },
      {
        role: 'PROCESS',
        altText:
          'The tree blocked in as a bare silhouette, the first three canopy animals outlined in white chalk and waiting for their infill.',
      },
      {
        role: 'PACKAGING',
        altText:
          'The boxed canvas standing on edge with corner guards fitted, the outer carton stencilled with this-way-up arrows.',
      },
    ],
  },
  {
    productSlug: 'roots-that-hold-the-river',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Gond banyan whose roots braid into the river beneath it, a green canopy over an indigo current.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the river’s white line breaking for a finger’s width mid-stream where the nib ran dry.',
      },
    ],
  },
  {
    // SOLD_ARCHIVED — the three archive shots.
    productSlug: 'the-first-forest',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Gond canvas of the first forest rising from a single seed, every tree doubling as an animal in ochre, green and charcoal.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the lowest branch carrying its ghost outline, the first drawing visible beneath the final one.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The back of the sold canvas, its stretcher bars pale with age and the title chalked across the middle rail.',
      },
    ],
  },

  // ── gond › gond-narrative ─────────────────────────────────────────────────────────────
  {
    productSlug: 'the-origin-of-the-crow',
    shots: [
      {
        role: 'HERO',
        altText:
          'A Gond story sheet in four stacked registers telling how the crow turned black, read from the bottom upward.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the third register’s border leaning a degree off true, the story bending the frame with it.',
      },
    ],
  },
  {
    productSlug: 'song-of-the-seven-brothers',
    shots: [
      {
        role: 'HERO',
        altText:
          'Seven trees standing for seven brothers beneath one unbroken line of stars crossing an indigo canvas.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the seventh tree’s dots grown slightly larger, the worn bamboo stylus leaving rounder marks.',
      },
    ],
  },
  {
    productSlug: 'gond-night-sky-giclee-run',
    shots: [
      {
        role: 'HERO',
        altText:
          'A giclée of a Gond star field, white dots and dashes strung in slow arcs across deep indigo.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the printed star arcs, each dot holding the slight halo of the original’s wet pigment.',
      },
    ],
  },

  // ── pichwai-kalamkari › pichwai-devotional ────────────────────────────────────────────
  {
    // Full recipe 5 of 6 — the statement pichwai.
    productSlug: 'srinathji-at-sharad-purnima',
    shots: [
      {
        role: 'HERO',
        altText:
          'A large pichwai of Srinathji beneath the shell-white sharad moon, lotus garlands crossing a deep indigo ground.',
      },
      {
        role: 'IN_ROOM_AT_SCALE',
        altText:
          'The full-height cloth hung in a stairwell, a person on the landing standing barely half its height.',
      },
      {
        role: 'IN_HAND_ON_BODY',
        altText:
          'Four hands unrolling the cloth across a long table, the moon at its centre still a forearm from either end.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the moon’s edge where thick shell-white pigment stands proud of the matt indigo ground.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The reverse of the cotton cloth, the indigo showing through as a pale blue ghost, with a stitched hanging sleeve at the top.',
      },
      {
        role: 'MAKERS_MARK',
        altText:
          'The studio’s three-dot ring painted small inside the lowest border lotus, in the same shell white as the moon.',
      },
      {
        role: 'PROCESS',
        altText:
          'The cloth on the studio floor in winter, the moon masked out with paper while the indigo ground goes down around it.',
      },
      {
        role: 'PACKAGING',
        altText:
          'The cloth rolled around a wide card tube, wrapped in unbleached muslin and tied at both ends before boxing.',
      },
    ],
  },
  {
    productSlug: 'evening-aarti-with-lotus-garlands',
    shots: [
      {
        role: 'HERO',
        altText:
          'An evening aarti pichwai: two rows of oil lamps and lotus garlands swagged between shrine pillars.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the doubled lamp flame that leads the row, one flame painted over the pause of another.',
      },
    ],
  },
  {
    productSlug: 'morning-darshan-in-winter',
    shots: [
      {
        role: 'HERO',
        altText:
          'A winter darshan pichwai, the deity wrapped in quilted robes of ivory and terracotta against indigo.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the robe’s quilting grid drifting off square across the chest fold, as real stitched quilting does.',
      },
    ],
  },
  {
    // SOLD_ARCHIVED — the three archive shots.
    productSlug: 'srinathji-with-the-morning-cows',
    shots: [
      {
        role: 'HERO',
        altText:
          'A pichwai of the morning darshan, cows crowding the shrine gate with bells and garlands picked out in shell gold.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the third cow where a pale halo rings her head, an earlier ear painted out beneath the surface.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The reverse of the cloth showing the shell gold as dull ochre spots, with a stitched hanging sleeve along the top edge.',
      },
    ],
  },

  // ── pichwai-kalamkari › pichwai-lotus-and-cows ────────────────────────────────────────
  {
    productSlug: 'lotus-pond-in-monsoon',
    shots: [
      {
        role: 'HERO',
        altText:
          'A pichwai of the lotus pond in full monsoon flood, flower heads riding high on black water.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the top wash where three real raindrops bloomed in the pigment and were left to stay.',
      },
    ],
  },
  {
    productSlug: 'the-herd-comes-home',
    shots: [
      {
        role: 'HERO',
        altText:
          'A pichwai of the herd filing home at dusk, every bell painted in shell gold except the lead cow’s.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the lead cow’s silver bell among gold ones, the shell gold ending one bell short of the row.',
      },
    ],
  },
  {
    productSlug: 'a-lotus-pichwai-to-order',
    shots: [
      {
        role: 'HERO',
        altText:
          'A commission-format lotus pichwai on cotton, sixty by ninety centimetres, lotus heads circling a dark pool.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of a lotus petal’s edge where the pigment sits in three layered coats on the cloth.',
      },
    ],
  },

  // ── pichwai-kalamkari › kalamkari-narrative ───────────────────────────────────────────
  {
    // Full recipe 6 of 6 — the Kalamkari flagship.
    productSlug: 'the-churning-of-the-ocean',
    shots: [
      {
        role: 'HERO',
        altText:
          'A kalamkari cloth of the churning of the ocean: gods and asuras hauling the serpent rope in iron-black line, the sea in alizarin red.',
      },
      {
        role: 'IN_ROOM_AT_SCALE',
        altText:
          'The kalamkari panel hung unframed from a wooden batten above a dining table, its dyed reds warm against a lime-washed wall.',
      },
      {
        role: 'IN_HAND_ON_BODY',
        altText:
          'The cloth draped over the painter’s forearm to show its weight and drape, the serpent rope running the length of the arm.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the sea where kalam cross-hatching sits inside the alizarin dye, the cotton weave visible through the colour.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The reverse of the cloth, the dyes struck clean through the cotton so the scene reads again in mirror, softer by a shade.',
      },
      {
        role: 'MAKERS_MARK',
        altText:
          'The studio’s dot-ring mark drawn with the kalam into the wave border at the lower right corner.',
      },
      {
        role: 'PROCESS',
        altText:
          'The cloth pegged out after a dye bath, the myrobalan ground still wet and the figures waiting for their red.',
      },
      {
        role: 'PACKAGING',
        altText:
          'The panel rolled in muslin around a card tube, a cotton tag tied at one end naming the dyes used.',
      },
    ],
  },
  {
    productSlug: 'kalamkari-panel-giclee-run',
    shots: [
      {
        role: 'HERO',
        altText:
          'A giclée of the kalamkari border vine, its leaves and tendrils repeating in terracotta on ivory rag.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the printed vine holding the kalam’s slight wobble, no two leaves quite alike.',
      },
    ],
  },
  {
    // Phase 9a §2.4 — the three-variant fixture's shots.
    productSlug: 'churning-of-the-ocean-print-run',
    shots: [
      {
        role: 'HERO',
        altText:
          'The churning of the ocean printed edge to edge on cotton rag, gods and asuras pulling the serpent rope in rows of kalam cross-hatch, indigo on ivory.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close crop of the printed serpent coils where the giclée lies flat on the rag, the ink of the original still reading as line, not tone.',
      },
    ],
  },
  {
    // SOLD_ARCHIVED — the three archive shots.
    productSlug: 'hanuman-carries-the-mountain',
    shots: [
      {
        role: 'HERO',
        altText:
          'Hanuman mid-flight with the herb mountain balanced on one palm, the sky behind him filled with fine kalam cross-hatching.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of the mountain where a dye shadow crosses the rock, the fold line from the indigo vat still legible.',
      },
      {
        role: 'REVERSE_EDGES_SIGNATURE',
        altText:
          'The reverse of the twice-dyed cloth, the indigo bled through evenly, with a pencilled title on the hem tape.',
      },
    ],
  },
  {
    productSlug: 'a-kalamkari-panel-to-order',
    shots: [
      {
        role: 'HERO',
        altText:
          'A made-to-order kalamkari panel: a narrative field ruled out in iron black on mordanted cotton cloth.',
      },
      {
        role: 'TEXTURE_MACRO',
        altText:
          'A close view of kalam pen strokes on mordanted cotton, the line swelling where the nib refilled.',
      },
    ],
  },
];

/** The six Collection heroes — one HERO per launch Collection, inserted before them. */
export const SEED_COLLECTION_HEROES: readonly SeedCollectionHero[] = [
  {
    collectionSlug: 'new-arrivals',
    altText:
      'The newest sheets of the season fanned out on the studio table, an evening aarti pichwai uppermost.',
    dominantHex: '#C98A2D',
  },
  {
    collectionSlug: 'one-of-one',
    altText:
      'A single Madhubani original on an otherwise bare wall, lit from the side to show the paper’s relief.',
    dominantHex: '#3A3733',
  },
  {
    collectionSlug: 'gifts-under-3000',
    altText:
      'Three small paintings leaning in a row on a wooden shelf: ink sparrows, paired fish and a marigold border.',
    dominantHex: '#C2402A',
  },
  {
    collectionSlug: 'gifts-for-a-new-home',
    altText:
      'A tree of life propped on bare floorboards against a freshly whitewashed wall, house keys and a marigold string beside it.',
    dominantHex: '#F1EAD8',
  },
  {
    collectionSlug: 'the-sold-archive',
    altText:
      'Five archive folders stacked beside a wrapped painting, each tied with cotton tape and labelled in pencil.',
    dominantHex: '#4A4640',
  },
  {
    collectionSlug: 'made-to-order',
    altText:
      'The work table cleared for a commission: stretched cotton, shell dishes of pigment and a bamboo kalam laid out.',
    dominantHex: '#2C3E66',
  },
];

/** Dimensions of the collection heroes — wide editorial banners, unlike the product shots. */
const COLLECTION_HERO_DIMENSIONS = { w: 2400, h: 1350 } as const;

export type SeedMediaRow = {
  readonly id: string;
  readonly cloudinaryPublicId: string;
  readonly ownerType: 'PRODUCT' | 'COLLECTION';
  readonly ownerId: string;
  readonly role: MediaRole;
  readonly altText: string;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string;
  readonly zoomAssetPublicId: string;
  readonly position: number;
  readonly isVideo: boolean;
  readonly videoDurationSec: null;
};

function leadColourHex(productSlug: string, colourFamilies: readonly string[]): string {
  const lead = colourFamilies[0];
  const hex = lead === undefined ? undefined : COLOUR_FAMILY_HEX[lead];
  if (hex === undefined) {
    throw new Error(`seed media: ${productSlug} has no mapped lead colour family`);
  }
  return hex;
}

/**
 * Build (and validate) every Media row the seed owns. Validation throws loudly at seed
 * time so a bad fixture can never seed a rule violation:
 *   - every shot list names a real, PUBLISHED fixture; the DRAFT is absent;
 *   - every PUBLISHED Product has a HERO and at least two shots (AC 2);
 *   - all eight roles appear on at least six Products (AC 2);
 *   - altText is >= 10 trimmed chars, never the owner Product's title, never duplicated
 *     within an owner (AC 3 — collection heroes are checked against their titles in
 *     collections.ts, where the titles live);
 *   - shot order follows the recipe, so `position` is contiguous from 0 per owner.
 */
export function buildSeedMediaRows(): readonly SeedMediaRow[] {
  const productBySlug = new Map(SEED_PRODUCTS.map((fixture) => [fixture.slug, fixture] as const));
  const seenSlugs = new Set<string>();
  const roleProductCounts = new Map<MediaRole, number>();
  const rows: SeedMediaRow[] = [];

  for (const entry of SEED_PRODUCT_MEDIA) {
    const fixture = productBySlug.get(entry.productSlug);
    if (fixture === undefined) {
      throw new Error(`seed media: unknown product slug ${entry.productSlug}`);
    }
    if (fixture.status !== 'PUBLISHED') {
      throw new Error(`seed media: ${entry.productSlug} is not PUBLISHED and must have no Media`);
    }
    if (seenSlugs.has(entry.productSlug)) {
      throw new Error(`seed media: duplicate shot list for ${entry.productSlug}`);
    }
    seenSlugs.add(entry.productSlug);

    const roles = entry.shots.map((shot) => shot.role);
    if (!roles.includes('HERO') || !roles.includes('TEXTURE_MACRO') || roles.length < 2) {
      throw new Error(`seed media: ${entry.productSlug} needs at least HERO + TEXTURE_MACRO`);
    }
    const ordered = [...roles].sort((a, b) => ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b));
    if (ordered.join(',') !== roles.join(',') || new Set(roles).size !== roles.length) {
      throw new Error(`seed media: ${entry.productSlug} shots must follow the recipe order once`);
    }

    const altTexts = new Set<string>();
    entry.shots.forEach((shot, index) => {
      if (shot.altText.trim().length < 10) {
        throw new Error(`seed media: ${entry.productSlug}/${shot.role} altText is too short`);
      }
      if (shot.altText === fixture.title) {
        throw new Error(`seed media: ${entry.productSlug}/${shot.role} altText is the title`);
      }
      if (altTexts.has(shot.altText)) {
        throw new Error(`seed media: ${entry.productSlug} repeats an altText`);
      }
      altTexts.add(shot.altText);
      roleProductCounts.set(shot.role, (roleProductCounts.get(shot.role) ?? 0) + 1);

      const dims = ROLE_DIMENSIONS[shot.role];
      const roleSegment = shot.role.toLowerCase();
      rows.push({
        id: seedProductMediaId(entry.productSlug, shot.role),
        cloudinaryPublicId: `loom-and-ochre/seed/${entry.productSlug}/${roleSegment}`,
        ownerType: 'PRODUCT',
        ownerId: seedProductId(entry.productSlug),
        role: shot.role,
        altText: shot.altText,
        width: dims.w,
        height: dims.h,
        dominantHex: leadColourHex(entry.productSlug, fixture.tags.colourFamily),
        zoomAssetPublicId: `loom-and-ochre/seed/${entry.productSlug}/${roleSegment}-zoom`,
        position: index,
        isVideo: false,
        videoDurationSec: null,
      });
    });
  }

  // Every PUBLISHED fixture has a shot list; the DRAFT (and only the DRAFT) has none.
  for (const fixture of SEED_PRODUCTS) {
    if (fixture.status === 'PUBLISHED' && !seenSlugs.has(fixture.slug)) {
      throw new Error(`seed media: PUBLISHED fixture ${fixture.slug} has no shots`);
    }
  }

  for (const role of ROLE_ORDER) {
    if ((roleProductCounts.get(role) ?? 0) < 6) {
      throw new Error(`seed media: role ${role} appears on fewer than 6 Products`);
    }
  }

  const collectionAlts = new Set<string>();
  SEED_COLLECTION_HEROES.forEach((hero) => {
    if (hero.altText.trim().length < 10) {
      throw new Error(`seed media: collection ${hero.collectionSlug} altText is too short`);
    }
    if (collectionAlts.has(hero.altText)) {
      throw new Error('seed media: two collection heroes share an altText');
    }
    collectionAlts.add(hero.altText);
    rows.push({
      id: seedCollectionHeroMediaId(hero.collectionSlug),
      cloudinaryPublicId: `loom-and-ochre/seed/${hero.collectionSlug}/hero`,
      ownerType: 'COLLECTION',
      // The Collection id is deterministic and minted the same way collections.ts mints it;
      // computed here (not imported) so media.ts stays import-cycle-free below collections.ts.
      ownerId: seedId('collection', hero.collectionSlug),
      role: 'HERO',
      altText: hero.altText,
      width: COLLECTION_HERO_DIMENSIONS.w,
      height: COLLECTION_HERO_DIMENSIONS.h,
      dominantHex: hero.dominantHex,
      zoomAssetPublicId: `loom-and-ochre/seed/${hero.collectionSlug}/hero-zoom`,
      position: 0,
      isVideo: false,
      videoDurationSec: null,
    });
  });

  return rows;
}

/**
 * Plant (or re-affirm) the photography record. Idempotent: upsert on the deterministic id;
 * the soft-delete trio is never touched (06a posture — a deleted photo stays deleted).
 * Runs BEFORE seedCollections: `Collection.heroMediaId` references the COLLECTION rows.
 */
export async function seedMedia(tx: Tx): Promise<void> {
  const rows = buildSeedMediaRows();
  await tx
    .insert(media)
    .values([...rows])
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
}
