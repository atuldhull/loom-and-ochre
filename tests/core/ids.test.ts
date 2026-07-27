import { newId } from '@repo/core';
import { describe, expect, it } from 'vitest';

describe('newId — UUID v7, time-sortable (DM-03)', () => {
  it('given a minted id, when inspected, then the version nibble is 7', () => {
    const id = newId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('given 1,000 ids minted in a tight loop, when compared as strings, then they are strictly ascending (no sleep, no flake)', () => {
    const ids = Array.from({ length: 1000 }, () => newId());
    for (let i = 1; i < ids.length; i += 1) {
      const previous = ids[i - 1];
      const current = ids[i];
      if (previous === undefined || current === undefined) throw new Error('unreachable');
      // The uuidv7 package guarantees monotonicity within a millisecond via its counter —
      // strictly greater, never equal, never less.
      expect(current > previous).toBe(true);
    }
  });
});
