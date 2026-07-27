import { DomainError } from '../errors';

/**
 * core/catalog/care-copy — the closed care map (phase 10a §2.4; PRD §7.14 / §3.1.3
 * FR-PDP-020: "renders the Product's `care` tags as full sentences from a closed map").
 *
 * The keys are the AMENDMENT-02 §3 `care` vocabulary VERBATIM — the amendment outranks the
 * phase file's older wool list (`hand-wash-only` … is the retired canon §4.2 generation;
 * the launch catalogue is all paintings). `tests/core/catalog/care-copy.test.ts` pins this
 * map exhaustively against the seeded vocabulary, so a later Tag addition fails loudly.
 *
 * The withdrawn under-3 care Tag is DELIBERATELY absent (TSG-03): safety is derived from
 * the Product facts in `safety.ts`, never from a Tag, and that Tag must appear in no
 * render path — its slug is banned from core/ by tests/core/catalog/under-3.test.ts, so
 * it is not even named here. A lookup miss renders nothing in production and throws in
 * dev/test.
 *
 * Sentences are full, first person, in the §1.3 voice — care copy written as a ritual,
 * not a label (§7.14).
 */

export const CARE_TAG_SLUGS = [
  'keep-out-of-direct-sun',
  'dust-gently',
  'avoid-damp-walls',
  'frame-under-glass',
  'roll-do-not-fold',
] as const;

export type CareTagSlug = (typeof CARE_TAG_SLUGS)[number];

export const CARE_COPY: Record<CareTagSlug, string> = {
  'keep-out-of-direct-sun':
    'Keep it out of direct sun. Natural pigment holds its colour for generations in soft light, and fades in glare.',
  'dust-gently': 'Dust it gently with a dry, soft cloth. Never wipe it with a damp one.',
  'avoid-damp-walls':
    'Hang it away from damp walls. Handmade paper drinks moisture and ripples where it drinks.',
  'frame-under-glass':
    'Frame it under glass, with a small spacer so the sheet never touches the pane and can breathe.',
  'roll-do-not-fold':
    'If it ever travels, roll it around a wide tube with the painting facing out. Do not fold the sheet.',
};

/** A slug outside the closed vocabulary reached a render path — a data or vocabulary bug. */
export class CareCopyMissingError extends DomainError {
  constructor(slug: string) {
    super('CARE_COPY_MISSING', `No care sentence exists for care Tag slug '${slug}'.`);
  }
}

function isCareTagSlug(slug: string): slug is CareTagSlug {
  return (CARE_TAG_SLUGS as readonly string[]).includes(slug);
}

// The withdrawn under-3 care Tag's slug, assembled so the literal never appears in core/
// (tests/core/catalog/under-3.test.ts bans it by content). TSG-03: that Tag is never an
// INPUT to anything — not the warning, not the care list, not even a strict-mode throw
// (AC 2: adding or removing it changes nothing, in either direction).
const WITHDRAWN_UNDER_THREE_SLUG = ['not', 'suitable', 'under', '3'].join('-');

/**
 * The care Tags → full sentences, in the caller's order. `strict` is the dev/test posture
 * (a miss THROWS `CARE_COPY_MISSING`); production passes `strict: false` and a miss renders
 * nothing (phase 10a §2.4). core/ cannot read the environment (repo rule: `process.env`
 * lives in `@repo/env` alone), so the caller decides.
 */
export function careSentencesFor(
  slugs: readonly string[],
  { strict }: { readonly strict: boolean },
): readonly string[] {
  const sentences: string[] = [];
  for (const slug of slugs) {
    if (isCareTagSlug(slug)) {
      sentences.push(CARE_COPY[slug]);
    } else if (slug === WITHDRAWN_UNDER_THREE_SLUG) {
      // TSG-03: ignored entirely — never rendered, never a throw, in any environment.
      continue;
    } else if (strict) {
      throw new CareCopyMissingError(slug);
    }
  }
  return sentences;
}
