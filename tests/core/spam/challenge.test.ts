import { NoopChallenge, type ChallengePort } from '@repo/core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14e §5 AC 8 — `core/spam/challenge.ts` exports a `ChallengePort` with EXACTLY ONE
 * implementation, and that implementation challenges nobody.
 *
 * §19.11.2 names Turnstile; FLOW-12.7 ("the script inventory is unchanged by this flow"),
 * §5.1.24 ("No CAPTCHA (WCAG 3.3.8)") and _context.md §6.7 forbid it. The two authorities that
 * speak about the CUSTOMER win, so the seam is defined and EMPTY. Flagged to the Lead PM.
 */

const CHALLENGE_FILE = fileURLToPath(
  new URL('../../../packages/core/src/spam/challenge.ts', import.meta.url),
);

describe('the challenge seam (§2D, AC 8)', () => {
  it('given NoopChallenge, when it verifies anything, then it allows and records that NO test was administered', async () => {
    const port: ChallengePort = NoopChallenge;
    expect(port.name).toBe('noop');
    await expect(port.verify(null, { formId: 'contact', ip: '203.0.113.9' })).resolves.toEqual({
      ok: true,
      challenged: false,
    });
    // Even handed a token it has no idea what to do with, it must not throw and must not fail
    // a human: a dead challenge provider is never a reason to lose a message (canon §13.9).
    await expect(port.verify('whatever', { formId: 'contact', ip: null })).resolves.toEqual({
      ok: true,
      challenged: false,
    });
  });

  it('given the challenge module, then NoopChallenge is the ONLY implementation in it', () => {
    const source = fs.readFileSync(CHALLENGE_FILE, 'utf8');
    const implementations = [...source.matchAll(/^export const (\w+): ChallengePort/gm)].map(
      (match) => match[1],
    );
    expect(implementations).toEqual(['NoopChallenge']);
  });

  it('given the whole core/spam tree, then no vendor challenge is named anywhere in its code', () => {
    const spamDir = path.dirname(CHALLENGE_FILE);
    for (const entry of fs.readdirSync(spamDir)) {
      const source = fs.readFileSync(path.join(spamDir, entry), 'utf8');
      // The comments in challenge.ts explain WHY Turnstile is refused, so the assertion is on
      // code: no import, no URL, no script src.
      expect(source).not.toMatch(
        /challenges\.cloudflare\.com|hcaptcha\.com|google\.com\/recaptcha/i,
      );
      expect(source).not.toMatch(/from '.*(turnstile|hcaptcha|recaptcha)/i);
    }
  });
});
