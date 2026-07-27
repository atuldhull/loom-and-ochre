import { isSignCountRegression } from '@repo/core/authz';
import { describe, expect, it } from 'vitest';

/**
 * Phase 31c §6 / AC 6 — THE CLONED-AUTHENTICATOR MATRIX, in the one place the rule lives.
 *
 * It is a pure comparison of two integers and it is worth its own file, because getting it wrong
 * in either direction is expensive: too strict locks Aarti out of her own Console with a
 * perfectly good phone; too loose lets a replayed assertion through.
 */

describe('isSignCountRegression (SEC-215, §2.1)', () => {
  it.each([
    ['a counter that went up', 5, 7, false],
    ['a counter that started counting', 0, 7, false],
    ['an authenticator that never counts', 0, 0, false],
    ['a counter that did not move', 7, 7, true],
    ['a counter that went backwards', 7, 5, true],
    ['a counter that reset to zero', 7, 0, true],
  ])('given %s, when the rule is applied, then it is %s', (_label, stored, presented, expected) => {
    expect(isSignCountRegression(stored, presented)).toBe(expected);
  });

  it('given a stored counter of zero, when ANY value is presented, then it is never a regression', () => {
    // Most platform passkeys — iCloud Keychain, Google Password Manager, Windows Hello — always
    // report 0, because a multi-device credential cannot keep one counter in sync. Treating that
    // as a clone would lock the owner out on the single most common authenticator there is.
    for (const presented of [0, 1, 42, 4_294_967_295]) {
      expect(isSignCountRegression(0, presented)).toBe(false);
    }
  });
});
