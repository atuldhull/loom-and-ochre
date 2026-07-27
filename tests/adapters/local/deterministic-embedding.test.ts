import {
  createDeterministicEmbeddingAdapter,
  deterministicEmbedding,
} from '@repo/adapter-local/deterministic-embedding';
import { EMBEDDING_DIMENSIONS } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 10C §6 — the deterministic dev adapter behind core/search's EmbeddingPort.
 * Pure string→vector arithmetic; no DB, no network, no vendor.
 */

const INPUT = {
  dominantHex: '#C98A2D',
  tags: [
    'colour-family:ochre',
    'material:handmade-paper',
    'technique:kachni-line-work',
    'size-class:medium',
  ],
};

function l2Norm(vector: readonly number[]): number {
  return Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
}

function cosine(a: readonly number[], b: readonly number[]): number {
  return a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);
}

describe('deterministicEmbedding (phase 10C §2.2)', () => {
  it('given any input, when embedded, then the vector has length 768 (EMBEDDING_DIMENSIONS)', () => {
    expect(deterministicEmbedding(INPUT)).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(deterministicEmbedding({ dominantHex: null, tags: [] })).toHaveLength(
      EMBEDDING_DIMENSIONS,
    );
  });

  it('given any input, when embedded, then the vector is L2-normalised — including the featureless input (no divide-by-zero)', () => {
    expect(l2Norm(deterministicEmbedding(INPUT))).toBeCloseTo(1, 9);
    expect(l2Norm(deterministicEmbedding({ dominantHex: null, tags: [] }))).toBeCloseTo(1, 9);
    expect(l2Norm(deterministicEmbedding({ dominantHex: '#2C3E66', tags: [] }))).toBeCloseTo(1, 9);
  });

  it('given the same input twice, when embedded, then the vectors are IDENTICAL (deterministic — the seed is reproducible)', () => {
    expect(deterministicEmbedding(INPUT)).toEqual(deterministicEmbedding(INPUT));
  });

  it('given the same tag SET in a different order, when embedded, then the vector is unchanged (set semantics, not order)', () => {
    const reversed = { ...INPUT, tags: [...INPUT.tags].reverse() };
    expect(deterministicEmbedding(reversed)).toEqual(deterministicEmbedding(INPUT));
  });

  it('given different inputs, when embedded, then the vectors differ — and shared features mean nearer, not farther', () => {
    const base = deterministicEmbedding(INPUT);
    const nearInput = {
      dominantHex: INPUT.dominantHex,
      // Three of four tags shared.
      tags: [
        'colour-family:ochre',
        'material:handmade-paper',
        'technique:kachni-line-work',
        'size-class:small',
      ],
    };
    const farInput = {
      dominantHex: '#2C3E66',
      tags: ['colour-family:indigo', 'material:cotton-cloth', 'technique:kalam-pen-work'],
    };
    const near = deterministicEmbedding(nearInput);
    const far = deterministicEmbedding(farInput);
    expect(near).not.toEqual(base);
    expect(far).not.toEqual(base);
    // The whole point of the vector: overlap orders similarity.
    expect(cosine(base, near)).toBeGreaterThan(cosine(base, far));
    expect(cosine(base, near)).toBeGreaterThan(0.75); // a genuine neighbour clears tier 1
    expect(cosine(base, far)).toBeLessThan(0.75); // an unrelated piece does not
  });

  it('given the port factory, when embedProduct resolves, then it returns the same vector as the pure function', async () => {
    const adapter = createDeterministicEmbeddingAdapter();
    await expect(adapter.embedProduct(INPUT)).resolves.toEqual(deterministicEmbedding(INPUT));
  });
});
