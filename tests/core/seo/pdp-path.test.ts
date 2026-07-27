import { PDP_PATH_PREFIX, pdpPath } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 35d — `pdpPath` is the ONE place `/products/{slug}` is built (PRD §6.12). Tiny, pure, and
 * tested here so `product.updateSlug` never hand-concatenates a redirect path.
 */
describe('pdpPath — the single source of a PDP path', () => {
  it('joins the prefix and the slug with no extra separator', () => {
    expect(pdpPath('indigo-fields-no-7')).toBe('/products/indigo-fields-no-7');
    expect(PDP_PATH_PREFIX).toBe('/products/');
    expect(pdpPath('x')).toBe(`${PDP_PATH_PREFIX}x`);
  });
});
