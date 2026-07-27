import { CARE_COPY, CARE_TAG_SLUGS, CareCopyMissingError, careSentencesFor } from '@repo/core';
import { SEED_TAGS } from '@repo/db/seed/data/tags';
import { describe, expect, it } from 'vitest';

/**
 * Phase 10a §6 — the care map is CLOSED and EXHAUSTIVE over the live care vocabulary
 * (AMENDMENT-02 §3, which re-cut canon §4.2; the amendment wins on catalogue content).
 * Adding a care Tag later fails this test loudly until the map gains its sentence.
 */

const LIVE_CARE_SLUGS = SEED_TAGS.filter((tag) => tag.type === 'care')
  .map((tag) => tag.slug)
  .sort();

describe('CARE_COPY — the closed map (§7.14 / FR-PDP-020)', () => {
  it('given the seeded care vocabulary, when compared to the map keys, then they match exactly', () => {
    expect([...CARE_TAG_SLUGS].sort()).toEqual(LIVE_CARE_SLUGS);
    expect(Object.keys(CARE_COPY).sort()).toEqual(LIVE_CARE_SLUGS);
  });

  it('given every sentence, when read, then it is a full first-person-voice sentence (ends with a full stop, not a label)', () => {
    for (const sentence of Object.values(CARE_COPY)) {
      expect(sentence.length).toBeGreaterThan(20);
      expect(sentence.endsWith('.')).toBe(true);
    }
  });

  it('given the withdrawn not-suitable-under-3 Tag, when the map is inspected, then it is DELIBERATELY absent (TSG-03)', () => {
    expect(Object.keys(CARE_COPY)).not.toContain('not-suitable-under-3');
    expect(LIVE_CARE_SLUGS).not.toContain('not-suitable-under-3');
  });
});

describe('careSentencesFor — the lookup', () => {
  it('given known slugs, when resolved, then the sentences in caller order', () => {
    expect(careSentencesFor(['dust-gently', 'keep-out-of-direct-sun'], { strict: true })).toEqual([
      CARE_COPY['dust-gently'],
      CARE_COPY['keep-out-of-direct-sun'],
    ]);
  });

  it('given a miss in dev/test (strict), when resolved, then it THROWS CARE_COPY_MISSING', () => {
    expect(() => careSentencesFor(['no-such-slug'], { strict: true })).toThrowError(
      CareCopyMissingError,
    );
    expect(() => careSentencesFor(['no-such-slug'], { strict: true })).toThrowError(
      /CARE_COPY_MISSING|No care sentence/,
    );
  });

  it('given the withdrawn under-3 Tag, when resolved in ANY mode, then it is ignored entirely — never rendered, never a throw (TSG-03 / AC 2)', () => {
    expect(careSentencesFor(['not-suitable-under-3', 'dust-gently'], { strict: true })).toEqual([
      CARE_COPY['dust-gently'],
    ]);
    expect(careSentencesFor(['not-suitable-under-3'], { strict: false })).toEqual([]);
  });

  it('given a miss in production (non-strict), when resolved, then it renders nothing — the miss is skipped', () => {
    expect(careSentencesFor(['no-such-slug', 'dust-gently'], { strict: false })).toEqual([
      CARE_COPY['dust-gently'],
    ]);
  });
});
