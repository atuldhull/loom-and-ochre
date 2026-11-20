import type { SeedProduct } from '../seed/data/products';

/**
 * The studio's REAL catalogue — the eleven paintings photographed on 2026-11-20.
 *
 * Loaded by `pnpm catalogue:load` (db/catalogue/load.ts), separately from the demo seed, which
 * stays untouched because the test suite depends on it.
 *
 * PLACEHOLDERS the owner still has to confirm (all editable later in the Console):
 *   - every price (USD placeholders; the INR base price is derived from it),
 *   - every size (estimated from the photo's proportions),
 *   - medium/paper (read from the photographs, not confirmed),
 *   - the "unique notes" line on each Piece (the honest flaw is the artist's to write).
 */

export type CataloguePainting = SeedProduct & {
  /** The photograph's file name in the source folder (D:\loom-and-ochre-images\raw). */
  readonly image: string;
  readonly heroAlt: string;
  readonly detailAlt: string;
  readonly dominantHex: string;
};

const UNIQUE_NOTES_PLACEHOLDER =
  'The artist’s own note on what makes this sheet itself will be added here.';

function painting(spec: {
  slug: string;
  sku: string;
  title: string;
  subtitle: string;
  description: string;
  story: string;
  categorySlug: string;
  /** The US price in whole dollars — the price US buyers see. */
  priceUsd: number;
  w: number;
  h: number;
  materials: string;
  tags: SeedProduct['tags'];
  /** The tradition / subject behind the piece — shown as "Inspiration" on the painting page. */
  inspiration: string;
  image: string;
  heroAlt: string;
  detailAlt: string;
  dominantHex: string;
}): CataloguePainting {
  const usdMinor = BigInt(spec.priceUsd) * 100n;
  // INR stays the mandatory base price (DB trigger); derived at ~₹85/$ and rounded to ₹100.
  const priceMinor = BigInt(Math.round((spec.priceUsd * 85) / 100) * 100) * 100n;
  const dimensionsMm = { w: spec.w, h: spec.h, d: 2 };
  return {
    slug: spec.slug,
    title: spec.title,
    subtitle: spec.subtitle,
    description: spec.description,
    story: spec.story,
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: spec.categorySlug,
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: null,
    publishedDaysAgo: 0,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: spec.materials,
    isHandmadeDeclaration: true,
    netWeightGrams: 200,
    customsValueUsdMinor: usdMinor,
    piece: { uniqueNotes: UNIQUE_NOTES_PLACEHOLDER, dimensionsMm },
    tags: spec.tags,
    provenance: { inspiration: spec.inspiration },
    variants: [
      {
        variantSlug: 'unframed',
        sku: spec.sku,
        title: 'Unframed original',
        optionValuesJson: null,
        weightGrams: 200,
        dimensionsMm,
        position: 0,
        isDefault: true,
        prices: [
          { currency: 'INR', priceMinor, costFloorMinor: priceMinor / 2n },
          { currency: 'USD', priceMinor: usdMinor, costFloorMinor: null },
        ],
        inventoryQuantity: 1,
        trackInventory: true,
      },
    ],
    image: spec.image,
    heroAlt: spec.heroAlt,
    detailAlt: spec.detailAlt,
    dominantHex: spec.dominantHex,
  };
}

const ON_PAPER = 'Acrylic colour and ink on paper';
const PAPER_TAGS = { material: ['acrylic-paint', 'ink', 'handmade-paper'] } as const;
const CARE = ['keep-out-of-direct-sun', 'frame-under-glass'];

export const CATALOGUE_PAINTINGS: readonly CataloguePainting[] = [
  painting({
    slug: 'dashavatar-ten-panels',
    inspiration:
      'The Dashavatar — the ten descents of Vishnu, from the fish Matsya to Kalki — is one of the oldest subjects in Mithila painting from Bihar, told panel by panel like a story.',
    sku: 'LO-MM-001',
    title: 'Dashavatar in Ten Panels',
    subtitle: 'The ten avatars of Vishnu, each in its own window',
    description:
      'A Madhubani painting of the Dashavatar: ten panels in two rows, each holding one avatar of Vishnu on its own coloured ground, framed by a pink and green double border.',
    story:
      'The Dashavatar is one of the oldest subjects in Mithila painting. Each panel is filled in fine line and solid colour, and the border repeats the same leaf motif all the way round.',
    categorySlug: 'mithila-figures-folklore',
    priceUsd: 480,
    w: 560,
    h: 380,
    materials: ON_PAPER,
    tags: {
      ...PAPER_TAGS,
      technique: ['hand-painted', 'kachni-line-work', 'bharni-colour-fill'],
      colourFamily: ['multicolour', 'indigo', 'mustard'],
      sizeClass: 'large',
      room: ['living-room', 'pooja-room'],
      occasion: ['housewarming', 'diwali'],
      care: CARE,
    },
    image: 'img01.jpg',
    heroAlt:
      'A wide Madhubani painting divided into ten panels, each showing one avatar of Vishnu on a different coloured ground inside a pink and green border.',
    detailAlt:
      'Close view of the central panels, showing the fine black outlines and the flat blocks of blue, yellow and red colour.',
    dominantHex: '#8A5A3B',
  }),
  painting({
    slug: 'saraswati-in-line',
    inspiration:
      'Saraswati, goddess of learning and music, drawn in kachni: the line-only style of Mithila painting, where hatching and dots carry the whole image.',
    sku: 'LO-MM-002',
    title: 'Saraswati in Line',
    subtitle: 'Black-and-white kachni line work on a deep green ground',
    description:
      'A Madhubani Saraswati drawn entirely in black kachni line on white, seated on a lotus with her veena and swan, set against a deep green ground under an ochre arch.',
    story:
      'Kachni is the line style of Mithila painting: no colour fill, only hatching, dots and fine strokes. Here it carries the whole figure, from the halo to the lotus petals.',
    categorySlug: 'mithila-figures-folklore',
    priceUsd: 260,
    w: 300,
    h: 400,
    materials: ON_PAPER,
    tags: {
      ...PAPER_TAGS,
      technique: ['hand-painted', 'kachni-line-work'],
      colourFamily: ['monochrome', 'forest-green', 'ochre'],
      sizeClass: 'medium',
      room: ['study', 'pooja-room'],
      occasion: ['just-because', 'birthday'],
      care: CARE,
    },
    image: 'img02.jpg',
    heroAlt:
      'Saraswati drawn in black-and-white line work, seated on a lotus playing the veena beside a swan, on a deep green ground under an ochre arch.',
    detailAlt:
      'Close view of the line work on the lotus and the swan, built from dense hatching, dots and curved strokes in black ink.',
    dominantHex: '#3E6B4F',
  }),
  painting({
    slug: 'the-big-fish-gond',
    inspiration:
      'In Gond art from central India the fish stands for plenty and good fortune; the pattern filling each body is as important as its outline.',
    sku: 'LO-GD-001',
    title: 'The Big Fish',
    subtitle: 'A Gond fish surrounded by five small ones',
    description:
      'A Gond painting of one large magenta fish curving around the sheet, its body filled with scale patterns, with five smaller fish in yellow, blue, orange and green swimming around it.',
    story:
      'In Gond painting the pattern inside the animal matters as much as its outline. Every fish here has its own fill: scales, stripes, dots and dashes.',
    categorySlug: 'gond-birds-and-beasts',
    priceUsd: 190,
    w: 300,
    h: 400,
    materials: ON_PAPER,
    tags: {
      ...PAPER_TAGS,
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['vermilion', 'mustard', 'multicolour'],
      sizeClass: 'medium',
      room: ['bedroom', 'kitchen-dining'],
      occasion: ['just-because', 'birthday'],
      care: CARE,
    },
    image: 'img03.jpg',
    heroAlt:
      'A large magenta fish curving across a white sheet, filled with scale patterns, with five small colourful fish swimming around it.',
    detailAlt:
      'Close view of the big fish’s body, showing rows of curved scales picked out in white and orange on magenta.',
    dominantHex: '#C2402A',
  }),
  painting({
    slug: 'tree-of-life-with-peacocks',
    inspiration:
      'The tree of life joins earth and sky in Mithila painting; peacocks at its roots are a sign of love and of the monsoon.',
    sku: 'LO-MM-003',
    title: 'Tree of Life with Peacocks',
    subtitle: 'A white-and-gold tree on a black ground',
    description:
      'A Madhubani tree of life in white, gold and red on a black ground, with a pair of peacocks at its roots, under a scalloped arch and inside a floral border.',
    story:
      'The tree of life is the signature subject of Mithila painting. Here the canopy is built from dozens of small flowers, and the black ground makes every line stand out.',
    categorySlug: 'mithila-tree-of-life',
    priceUsd: 380,
    w: 300,
    h: 420,
    materials: ON_PAPER,
    tags: {
      ...PAPER_TAGS,
      technique: ['hand-painted', 'kachni-line-work', 'bharni-colour-fill'],
      colourFamily: ['charcoal', 'ochre', 'ivory'],
      sizeClass: 'medium',
      room: ['living-room', 'hallway'],
      occasion: ['housewarming', 'wedding'],
      care: CARE,
    },
    image: 'img04.jpg',
    heroAlt:
      'A tree of life in white and gold filling a black ground, with two peacocks at its base and a floral border all around.',
    detailAlt:
      'Close view of the canopy, showing small white and gold flowers drawn with fine lines against the black ground.',
    dominantHex: '#3A3733',
  }),
  painting({
    slug: 'saraswati-on-the-lotus',
    inspiration:
      'Saraswati seated on a lotus with her veena and swan, painted in bharni — the filled-colour style of Mithila painting.',
    sku: 'LO-MM-004',
    title: 'Saraswati on the Lotus',
    subtitle: 'In full colour, with veena and swan',
    description:
      'A Madhubani Saraswati in yellow and pink, seated on a pink lotus playing the veena beside a white swan, on a deep green ground under an ochre arch.',
    story:
      'This is the coloured companion to Saraswati in Line: the same goddess and the same arch, here in bharni, the filled-colour style of Mithila painting.',
    categorySlug: 'mithila-figures-folklore',
    priceUsd: 260,
    w: 300,
    h: 400,
    materials: ON_PAPER,
    tags: {
      ...PAPER_TAGS,
      technique: ['hand-painted', 'bharni-colour-fill'],
      colourFamily: ['forest-green', 'mustard', 'vermilion'],
      sizeClass: 'medium',
      room: ['study', 'pooja-room'],
      occasion: ['birthday', 'just-because'],
      care: CARE,
    },
    image: 'img05.jpg',
    heroAlt:
      'Saraswati in a yellow sari seated on a pink lotus, playing the veena beside a white swan, on a deep green ground under an ochre arch.',
    detailAlt:
      'Close view of the goddess’s face, crown and halo, with fine patterns drawn over the yellow and gold colour.',
    dominantHex: '#3E6B4F',
  }),
  painting({
    slug: 'krishna-with-the-gopis',
    inspiration:
      'Krishna among the gopis is one of the best-loved scenes of Indian devotional art: music, friendship and play under a shining sun.',
    sku: 'LO-MM-005',
    title: 'Krishna with the Gopis',
    subtitle: 'A court of attendants under the sun and lotuses',
    description:
      'A Madhubani painting of blue Krishna seated among gopis in patterned saris, under arches hung with lotuses and a smiling sun, inside a red and white border.',
    story:
      'Krishna among the gopis is a favourite scene in Mithila painting. Every sari carries its own pattern, and the floor below is laid in a lattice of blue and white.',
    categorySlug: 'mithila-figures-folklore',
    priceUsd: 340,
    w: 420,
    h: 330,
    materials: ON_PAPER,
    tags: {
      ...PAPER_TAGS,
      technique: ['hand-painted', 'kachni-line-work', 'bharni-colour-fill'],
      colourFamily: ['multicolour', 'indigo', 'mustard'],
      sizeClass: 'medium',
      room: ['living-room', 'pooja-room'],
      occasion: ['housewarming', 'wedding'],
      care: CARE,
    },
    image: 'img06.jpg',
    heroAlt:
      'Blue Krishna seated among women in patterned saris, under arches with lotuses and a sun, on a blue lattice floor inside a red border.',
    detailAlt:
      'Close view of the central figures, showing the patterned saris and jewellery drawn in fine black line over bright colour.',
    dominantHex: '#8A5A3B',
  }),
  painting({
    slug: 'elephant-under-the-tree',
    inspiration:
      'The elephant is strength and good luck in Gond art; here it shares its tree with the birds, as Gond stories so often do.',
    sku: 'LO-GD-002',
    title: 'Elephant under the Tree',
    subtitle: 'A Gond elephant with two birds',
    description:
      'A Gond painting of a maroon and orange elephant standing beneath a tree, one bird on its head and another in the green branches above.',
    story:
      'The elephant’s whole body is filled with the dot-and-dash patterns Gond painting is known for, while the tree trunk is built from rows of small marks.',
    categorySlug: 'gond-birds-and-beasts',
    priceUsd: 210,
    w: 300,
    h: 400,
    materials: ON_PAPER,
    tags: {
      ...PAPER_TAGS,
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['terracotta', 'forest-green', 'vermilion'],
      sizeClass: 'medium',
      room: ['bedroom', 'living-room'],
      occasion: ['just-because', 'housewarming'],
      care: CARE,
    },
    image: 'img07.jpg',
    heroAlt:
      'A maroon and orange elephant beneath a tree with green branches, one bird on its head and another perched above.',
    detailAlt:
      'Close view of the elephant’s head and ear, filled with rows of tiny dots and dashes in orange and red.',
    dominantHex: '#A9552E',
  }),
  painting({
    slug: 'navdurga-nine-forms',
    inspiration:
      'The Navdurga — the nine forms of the goddess Durga — are honoured one each night during Navratri.',
    sku: 'LO-MM-006',
    title: 'Navdurga, the Nine Forms',
    subtitle: 'The nine forms of Durga in a three-by-three grid',
    description:
      'A Madhubani painting of the Navdurga: nine panels in a three-by-three grid, each showing one form of Durga with her mount, inside a red and green border.',
    story:
      'Each of the nine forms is worshipped on one night of Navratri. Every panel has its own coloured ground, so the grid reads one form at a time.',
    categorySlug: 'mithila-figures-folklore',
    priceUsd: 440,
    w: 380,
    h: 500,
    materials: ON_PAPER,
    tags: {
      ...PAPER_TAGS,
      technique: ['hand-painted', 'kachni-line-work', 'bharni-colour-fill'],
      colourFamily: ['multicolour', 'vermilion', 'mustard'],
      sizeClass: 'large',
      room: ['pooja-room', 'living-room'],
      occasion: ['diwali', 'housewarming'],
      care: CARE,
    },
    image: 'img08.jpg',
    heroAlt:
      'Nine panels in a three-by-three grid, each showing a form of Durga with her mount on a different coloured ground, inside a red and green border.',
    detailAlt:
      'Close view of the centre panels, showing the goddess’s many arms and her mount drawn in fine line over bright colour.',
    dominantHex: '#8A5A3B',
  }),
  painting({
    slug: 'vishnu-on-the-serpent',
    inspiration:
      'Anantashayana: Vishnu resting on the serpent Shesha between the ages of the world, with the forms he takes when he wakes all around him.',
    sku: 'LO-MM-007',
    title: 'Vishnu on the Serpent',
    subtitle: 'Anantashayana at the centre, the avatars around him',
    description:
      'A Madhubani painting with Vishnu resting on the serpent Shesha in the central panel, surrounded by panels of his avatars, inside a pink and green border.',
    story:
      'Vishnu asleep on the cosmic serpent is the still centre of this painting; the avatars around him are the forms he takes when he wakes.',
    categorySlug: 'mithila-figures-folklore',
    priceUsd: 480,
    w: 560,
    h: 440,
    materials: ON_PAPER,
    tags: {
      ...PAPER_TAGS,
      technique: ['hand-painted', 'kachni-line-work', 'bharni-colour-fill'],
      colourFamily: ['multicolour', 'indigo', 'forest-green'],
      sizeClass: 'large',
      room: ['living-room', 'pooja-room'],
      occasion: ['housewarming', 'diwali'],
      care: CARE,
    },
    image: 'img09.jpg',
    heroAlt:
      'A wide painting with Vishnu reclining on a coiled serpent in the central panel, surrounded by eleven smaller panels of his avatars.',
    detailAlt:
      'Close view of the central panel, showing Vishnu on the serpent’s coils and the green trees on either side.',
    dominantHex: '#8A5A3B',
  }),
  painting({
    slug: 'the-buddha-at-rest',
    inspiration:
      'A study of stillness — the Buddha with lowered eyes, the light behind him standing in for a halo.',
    sku: 'LO-CT-001',
    title: 'The Buddha at Rest',
    subtitle: 'A portrait in acrylic, eyes lowered, on a glowing yellow ground',
    description:
      'An acrylic portrait of the Buddha’s face with lowered eyes and a calm smile, the curled hair painted in grey, against a yellow ground that brightens around the head.',
    story:
      'A quiet departure from the folk traditions: the Buddha painted in soft, blended acrylic, the light behind him doing the work of a halo.',
    categorySlug: 'contemporary-portraits',
    priceUsd: 240,
    w: 300,
    h: 400,
    materials: 'Acrylic on canvas board',
    tags: {
      material: ['acrylic-paint', 'canvas'],
      technique: ['hand-painted'],
      colourFamily: ['mustard', 'terracotta', 'charcoal'],
      sizeClass: 'medium',
      room: ['study', 'bedroom', 'office-reception'],
      occasion: ['just-because', 'corporate-gifting'],
      care: ['keep-out-of-direct-sun', 'dust-gently'],
    },
    image: 'img10.jpg',
    heroAlt:
      'The Buddha’s face with lowered eyes and a gentle smile, grey curled hair and a red mark on the forehead, against a glowing yellow ground.',
    detailAlt:
      'Close view of the Buddha’s closed eyes and the soft blending of the skin tones in acrylic.',
    dominantHex: '#C9A227',
  }),
  painting({
    slug: 'lotuses-in-the-window',
    inspiration:
      'Pichwai paintings from Nathdwara in Rajasthan are full of lotus ponds; this one lifts the lotuses into a jharokha, the arched window of a palace.',
    sku: 'LO-PW-001',
    title: 'Lotuses in the Window',
    subtitle: 'A small Pichwai of pink lotuses in a yellow arch',
    description:
      'A small Pichwai-style painting of pink lotuses and green lotus leaves rising inside a yellow arched window, on a blue ground with a white lattice pattern.',
    story:
      'Lotus ponds fill the lower edge of many Pichwai hangings. This small study lifts the lotuses into their own window.',
    categorySlug: 'pichwai-lotus-and-cows',
    priceUsd: 160,
    w: 250,
    h: 330,
    materials: 'Acrylic on canvas board',
    tags: {
      material: ['acrylic-paint', 'canvas'],
      technique: ['hand-painted'],
      colourFamily: ['mustard', 'indigo', 'forest-green'],
      sizeClass: 'small',
      room: ['bedroom', 'hallway'],
      occasion: ['housewarming', 'just-because'],
      care: ['keep-out-of-direct-sun', 'dust-gently'],
    },
    image: 'img11.jpg',
    heroAlt:
      'Pink lotuses and round green lotus leaves rising inside a yellow arched window, on a blue ground with a white lattice pattern.',
    detailAlt:
      'Close view of the lotus flowers, showing the soft pink petals and the dark green leaves against the yellow arch.',
    dominantHex: '#C9A227',
  }),
];
