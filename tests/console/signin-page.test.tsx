import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import {
  PASSKEY_BUTTON_LABEL,
  PASSKEY_NONE_REGISTERED_COPY,
  PASSKEY_OFFLINE_COPY,
  PASSKEY_TIMEOUT_MS,
  PASSKEY_UNSUPPORTED_COPY,
  PASSKEY_WAITING_COPY,
  passkeyRateLimitedCopy,
} from '../../apps/console/src/app/console-copy';
import { PasskeyStep } from '../../apps/console/src/app/signin/passkey-step';
import {
  GOOGLE_BUTTON_LABEL,
  OIDC_START_PATH,
  SignInView,
} from '../../apps/console/src/app/signin/sign-in-view';

/**
 * Phase 30a §2.3 / criterion 8 — `PAGE-ADM-01` at first paint.
 *
 * The view is a pure component taking the brand name as a prop, so the property that matters —
 * **the brand is env-driven and never a literal (D3)** — is provable by passing a value the
 * source cannot contain, without booting Next. `apps/console/src/app/signin/page.tsx` is the
 * three-line wrapper that supplies `env.NEXT_PUBLIC_BRAND_NAME`.
 *
 * The file name is `.test.tsx`, not the phase file's `.test.ts`: it renders JSX, and the repo
 * already uses `.tsx` for every spec that does (`tests/content`, `tests/ui`).
 */

const NOT_THE_REAL_BRAND = 'Zzz Placeholder Studio';

function markupFor(brandName: string): string {
  return renderToStaticMarkup(<SignInView brandName={brandName} />);
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('/signin', () => {
  it('given a brand name from the environment, when the page renders, then it is the line on the page', () => {
    const markup = markupFor(NOT_THE_REAL_BRAND);
    expect(markup).toContain(`${NOT_THE_REAL_BRAND} Studio Console.`);
  });

  it('given the component source, when it is rendered with another brand, then no literal leaks through', () => {
    // D3 in one assertion: nothing about "PREETISINGHARTS" — or any other brand — is baked in.
    expect(markupFor('Aleph')).not.toContain('PREETISINGH');
    expect(markupFor('Aleph')).toContain('Aleph Studio Console.');
  });

  it('given the rendered page, when its headings are counted, then there is exactly one h1', () => {
    const markup = markupFor(NOT_THE_REAL_BRAND);
    expect(markup.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(markup).not.toMatch(/<h[2-6][\s>]/);
  });

  it('given the rendered page, when the form is read, then it posts to the OIDC start path', () => {
    document.body.innerHTML = markupFor(NOT_THE_REAL_BRAND);
    const form = document.querySelector('form');
    expect(form?.getAttribute('method')).toBe('post');
    expect(form?.getAttribute('action')).toBe(OIDC_START_PATH);
    expect(OIDC_START_PATH).toBe('/api/admin/oidc/start');
  });

  it('given the rendered page, when the button is read, then it is a real, enabled submit named Continue with Google', () => {
    document.body.innerHTML = markupFor(NOT_THE_REAL_BRAND);
    const button = document.querySelector('button');
    expect(button?.getAttribute('type')).toBe('submit');
    expect(button?.textContent).toBe(GOOGLE_BUTTON_LABEL);
    expect(GOOGLE_BUTTON_LABEL).toBe('Continue with Google');
    // The route behind it does not exist yet and the post 404s. That is phase 30a's expected
    // outcome — disabling the button to hide the 404 would fail constraint 7 and would have to
    // be undone in 30e.
    expect(button?.hasAttribute('disabled')).toBe(false);
  });

  it('given the rendered page, when it is scanned, then it loads no script from any origin', () => {
    // SEC-260: zero third-party scripts on the admin origin. This page contributes none of its
    // own at all — the only scripts in the served document are Next's first-party bundles,
    // which carry the per-response nonce.
    expect(markupFor(NOT_THE_REAL_BRAND)).not.toMatch(/<script/i);
    expect(markupFor(NOT_THE_REAL_BRAND)).not.toMatch(/<iframe/i);
  });

  it('given the rendered page, when axe runs, then there are zero critical or serious violations', async () => {
    document.body.innerHTML = markupFor(NOT_THE_REAL_BRAND);
    // jsdom has no layout engine, so colour-contrast and target-size are reported as
    // "incomplete" rather than checked — those two are verified by hand in a browser. Everything
    // structural (accessible name, one h1, form labelling, landmark, lang) is checked here.
    const results = await axe.run(document.body, {
      resultTypes: ['violations'],
    });
    const blocking = results.violations.filter(
      (violation) => violation.impact === 'critical' || violation.impact === 'serious',
    );
    expect(blocking.map((violation) => violation.id)).toStrictEqual([]);
  });
});

/**
 * Phase 31c §2.3 — step 2 of `PAGE-ADM-01`. The copy below is quoted from the PRD's states table
 * and is asserted here so that a rewrite that softens it fails a spec rather than a review.
 */
describe('/signin — the passkey step (PAGE-ADM-01, phase 31c)', () => {
  function passkeyMarkup(): string {
    return renderToStaticMarkup(
      <SignInView brandName={NOT_THE_REAL_BRAND} googleDone>
        <PasskeyStep landingPath="/" />
      </SignInView>,
    );
  }

  it('given Google has succeeded, when the page renders, then the Google button is GONE and the passkey button is there', () => {
    const markup = passkeyMarkup();
    expect(markup).toContain(PASSKEY_BUTTON_LABEL);
    expect(PASSKEY_BUTTON_LABEL).toBe('Use your passkey');
    // Pressing "Continue with Google" again would start a second OIDC round trip for a session
    // she already holds. The two steps are never on screen together.
    expect(markup).not.toContain(GOOGLE_BUTTON_LABEL);
  });

  it('given the passkey step, when it renders, then the status lives in a polite live region', () => {
    document.body.innerHTML = passkeyMarkup();
    const status = document.querySelector('[aria-live="polite"]');
    expect(status).not.toBeNull();
  });

  it('given the PRD states table, when the copy is read, then every line is verbatim', () => {
    expect(PASSKEY_WAITING_COPY).toBe('Waiting for your passkey…');
    expect(PASSKEY_TIMEOUT_MS).toBe(60_000);
    expect(PASSKEY_NONE_REGISTERED_COPY).toBe(
      'This account has no passkey yet. Use a recovery code to register one.',
    );
    expect(PASSKEY_UNSUPPORTED_COPY).toBe(
      'This browser cannot use passkeys. Open the Console in Chrome or Safari on a device you trust.',
    );
    expect(PASSKEY_OFFLINE_COPY).toBe(
      'You are offline. The Console needs a connection to sign you in.',
    );
  });

  it('given a rate-limit window that ends at 14:20, when the copy is built, then it says so', () => {
    // Rendered in the viewer's own locale — a 24-hour clock she cannot read is not honest — so
    // the assertion is about the SHAPE and the number, not about one locale's punctuation.
    const copy = passkeyRateLimitedCopy(new Date('2026-07-22T14:20:00'));
    expect(copy.startsWith('Too many attempts. Try again after ')).toBe(true);
    expect(copy).toContain('20');
    expect(copy.endsWith('.')).toBe(true);
  });

  it('given the passkey step, when axe runs, then there are zero critical or serious violations', async () => {
    document.body.innerHTML = passkeyMarkup();
    const results = await axe.run(document.body, { resultTypes: ['violations'] });
    const blocking = results.violations.filter(
      (violation) => violation.impact === 'critical' || violation.impact === 'serious',
    );
    expect(blocking.map((violation) => violation.id)).toStrictEqual([]);
  });

  it('given the rendered passkey step, when it is scanned, then it loads no script from any origin', () => {
    expect(passkeyMarkup()).not.toMatch(/<script/i);
    expect(passkeyMarkup()).not.toMatch(/<iframe/i);
  });
});
