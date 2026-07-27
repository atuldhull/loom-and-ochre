import { careSection, p, page } from './blocks';

/**
 * /pages/care — PRD §5.1.26, template `care-hub` (phase 12E §2.2). The dek is the
 * phase-locked verbatim sentence. The five anchors are the closed `care` Tag vocabulary —
 * AMENDMENT-02 §3's painting values, which outrank the retired canon §4.2 wool list (the
 * phase file's own header: where they disagree on catalogue content, the amendment wins) —
 * so a PDP resolves `care:dust-gently` → `/pages/care#dust-gently` with no mapping, and
 * `/shop?care={anchor}` is a real, live facet.
 */
export const care = page({
  slug: 'care',
  title: 'How to care for it',
  dek: 'It will soften for ten years. Here is how to help it.',
  seoTitle: 'How to care for it',
  seoDescription:
    'How to live with a hand-painted work on handmade paper: light, dust, damp, framing and travel — five small habits that keep the colour honest for decades.',
  body: [
    p(
      'Natural pigment on handmade paper does not stay frozen — it settles. The colours deepen where they were laid thick, the sheet relaxes into its frame, and in ten years the piece will look more at home on your wall than it did on day one. Care is not a ritual of fear; it is five small habits.',
    ),
    p(
      'Every piece’s page lists the care notes that apply to it, and each note links straight to its section below — so the card in the box, the product page and this page always say the same thing.',
    ),
  ],
  careSections: [
    careSection(
      'keep-out-of-direct-sun',
      'Keep it out of direct sun',
      'Natural pigment holds its colour for generations in soft light, and fades in glare. Hang the piece where daylight reaches it sideways, not head-on — across the room from a window is lovely, directly opposite a south-facing one is not. If a wall gets an hour of hard afternoon sun, that hour will do more ageing than the rest of the decade put together.',
    ),
    careSection(
      'dust-gently',
      'Dust it gently',
      'Once a month, take a dry, soft cloth or a wide soft brush and move it lightly across the glass or the sheet, always in one direction. Never wipe with a damp cloth, and never use a spray — moisture and solvents reach the pigment faster than you would believe. Dust is patient; you can afford to be patient with it too.',
    ),
    careSection(
      'avoid-damp-walls',
      'Hang it away from damp walls',
      'Handmade paper drinks moisture and ripples where it drinks. Keep the piece off walls that carry plumbing, off freshly plastered surfaces, and out of bathrooms and kitchen steam. In monsoon months, leave a finger’s width of air behind the frame so the wall can breathe without pressing its damp against the sheet. If a room smells of rain indoors, the painting does not belong in it.',
    ),
    careSection(
      'frame-under-glass',
      'Frame it under glass',
      'Glass is the piece’s best coat: it keeps off dust, fingers and kitchen air. Ask your framer for a small spacer so the sheet never touches the pane and can breathe, and for acid-free mounting board behind it. Skip the cheap adhesive mounts — a good framer will hinge the sheet with paper tape so nothing is ever glued to the work itself.',
    ),
    careSection(
      'roll-do-not-fold',
      'If it travels, roll it',
      'An unframed sheet should travel rolled around a wide tube — painting facing out, wrapped first in acid-free tissue — never folded, and never rolled tight around its own emptiness. A fold is the one injury this paper cannot forgive; a gentle roll it forgets within a day of lying flat. This is exactly how the piece first travelled to you.',
    ),
  ],
});
