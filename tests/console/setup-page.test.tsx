import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ADD_FIRST_PASSKEY_LABEL,
  ADD_SECOND_PASSKEY_LABEL,
  DEVICE_NAME_LABEL,
  DOWNLOAD_CODES_LABEL,
  FINISH_SETUP_LABEL,
  PRINT_CODES_LABEL,
  SAVED_CODES_LABEL,
  SHOW_RECOVERY_CODES_LABEL,
  TENTH_CODE_LABEL,
  TENTH_CODE_MISMATCH_COPY,
  recoveryCodesFilename,
} from '../../apps/console/src/app/console-copy';
import { SetupView } from '../../apps/console/src/app/setup/setup-view';

/**
 * Phase 31c §5 AC 10 — `/setup` (`PAGE-ADM-02`): the exact labels, the keyboard, paste, and zero
 * critical/serious axe violations.
 *
 * The view is a client component and the specs render it directly, so the properties that matter
 * — **the labels are the PRD's, verbatim**, the tenth-code field is a real labelled input, and
 * **paste is never blocked** (WCAG 3.3.8) — are provable without booting Next or a browser.
 */

const TEN_CODES = [
  '0123-4567-89AB',
  '1234-5678-9ABC',
  '2345-6789-ABCD',
  '3456-789A-BCDE',
  '4567-89AB-CDEF',
  '5678-9ABC-DEFG',
  '6789-ABCD-EFGH',
  '789A-BCDE-FGHJ',
  '89AB-CDEF-GHJK',
  '9ABC-DEFG-HJKM',
];

function markupFor(passkeyCount: number): string {
  return renderToStaticMarkup(
    <SetupView
      brandName="Zzz Placeholder Studio"
      passkeyCount={passkeyCount}
      deviceLabels={passkeyCount > 0 ? ['My phone'] : []}
      consoleRootPath="/"
    />,
  );
}

async function blockingViolations(): Promise<string[]> {
  // jsdom has no layout engine, so colour-contrast and target-size come back "incomplete" rather
  // than checked — those two are verified by hand in a browser at 360 px. Everything structural
  // (accessible name, one h1, label association, landmark, heading order) is checked here.
  const results = await axe.run(document.body, { resultTypes: ['violations'] });
  return results.violations
    .filter((violation) => violation.impact === 'critical' || violation.impact === 'serious')
    .map((violation) => violation.id);
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('/setup — the exact labels (PAGE-ADM-02)', () => {
  it('given no passkey yet, when it renders, then the button is “Add this device as a passkey”', () => {
    const markup = markupFor(0);
    expect(markup).toContain(ADD_FIRST_PASSKEY_LABEL);
    expect(ADD_FIRST_PASSKEY_LABEL).toBe('Add this device as a passkey');
    expect(markup).not.toContain(SHOW_RECOVERY_CODES_LABEL);
  });

  it('given one passkey, when it renders, then the button is “Add a second passkey” and the codes are not offered', () => {
    const markup = markupFor(1);
    expect(markup).toContain(ADD_SECOND_PASSKEY_LABEL);
    expect(ADD_SECOND_PASSKEY_LABEL).toBe('Add a second passkey');
    // SEC-217: two passkeys come FIRST. There is nothing to recover to until there are two.
    expect(markup).not.toContain(SHOW_RECOVERY_CODES_LABEL);
  });

  it('given two passkeys, when it renders, then “Show my recovery codes” appears and Finish setup does not', () => {
    const markup = markupFor(2);
    expect(markup).toContain(SHOW_RECOVERY_CODES_LABEL);
    expect(SHOW_RECOVERY_CODES_LABEL).toBe('Show my recovery codes');
    // `Finish setup` exists only after the acknowledgement the SERVER accepted.
    expect(markup).not.toContain(FINISH_SETUP_LABEL);
  });

  it('given any state, when it renders, then there is exactly one h1 and a Device name label', () => {
    const markup = markupFor(1);
    expect(markup.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(markup).toContain(DEVICE_NAME_LABEL);
    expect(markup).toContain('for="device-name"');
  });

  it('given the rendered page, when it is scanned, then it loads no script and no iframe (SEC-260)', () => {
    expect(markupFor(2)).not.toMatch(/<script/i);
    expect(markupFor(2)).not.toMatch(/<iframe/i);
  });

  it.each([0, 1, 2])(
    'given %i passkeys, when axe runs, then there are zero critical or serious violations',
    async (count) => {
      document.body.innerHTML = markupFor(count);
      expect(await blockingViolations()).toStrictEqual([]);
    },
  );

  it('given a brand name and a date, when the download filename is built, then it is a plain .txt', () => {
    expect(recoveryCodesFilename('PREETISINGHARTS', new Date('2026-07-22T09:00:00Z'))).toBe(
      'preetisingharts-recovery-codes-2026-07-22.txt',
    );
  });
});

describe('/setup — the recovery codes and the tenth-code field (AC 2, AC 10)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: unknown) => {
        const path = String(input);
        if (path.endsWith('/recovery/generate')) {
          return Promise.resolve(
            new Response(JSON.stringify({ codes: TEN_CODES }), { status: 200 }),
          );
        }
        // Anything else in these specs is the acknowledgement, and it REFUSES — so the assertions
        // below are about a typo, which must enable nothing.
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'RECOVERY_CODE_MISMATCH' }), { status: 400 }),
        );
      }),
    );
  });

  async function showCodes() {
    render(
      <SetupView
        brandName="Zzz Placeholder Studio"
        passkeyCount={2}
        deviceLabels={['My phone', 'The key in the kitchen drawer']}
        consoleRootPath="/"
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: SHOW_RECOVERY_CODES_LABEL }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: DOWNLOAD_CODES_LABEL })).toBeDefined();
    });
  }

  it('given the codes are shown, when the panel renders, then all ten appear with download and print', async () => {
    await showCodes();

    for (const code of TEN_CODES) expect(screen.getByText(code)).toBeDefined();
    expect(screen.getByRole('button', { name: PRINT_CODES_LABEL })).toBeDefined();
    expect(screen.queryByRole('button', { name: SHOW_RECOVERY_CODES_LABEL })).toBeNull();
  });

  it('given an empty field, when the panel renders, then “I have saved these codes” is disabled', async () => {
    await showCodes();

    const saved = screen.getByRole('button', { name: SAVED_CODES_LABEL });
    expect(saved.hasAttribute('disabled')).toBe(true);
    expect(SAVED_CODES_LABEL).toBe('I have saved these codes');
  });

  it('given a half-typed code, when it is entered, then the button stays disabled', async () => {
    await showCodes();

    const field = screen.getByLabelText(TENTH_CODE_LABEL);
    await userEvent.type(field, '9ABC-DEF');
    expect(screen.getByRole('button', { name: SAVED_CODES_LABEL }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('given a PASTED code, when it lands in the field, then it is accepted and the button enables (WCAG 3.3.8)', async () => {
    await showCodes();

    // She is copying from the `.txt` she just downloaded. Paste is never blocked — there is no
    // `onPaste` handler on this input, and there must never be one.
    const field = screen.getByLabelText(TENTH_CODE_LABEL);
    field.focus();
    await userEvent.paste('9ABC-DEFG-HJKM');

    expect((field as HTMLInputElement).value).toBe('9ABC-DEFG-HJKM');
    expect(screen.getByRole('button', { name: SAVED_CODES_LABEL }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('given a WRONG tenth code, when it is submitted, then the server refuses it and Finish setup never appears', async () => {
    await showCodes();

    const field = screen.getByLabelText(TENTH_CODE_LABEL);
    field.focus();
    await userEvent.paste('0123-4567-89AB');
    await userEvent.click(screen.getByRole('button', { name: SAVED_CODES_LABEL }));

    await waitFor(() => {
      expect(screen.getByText(TENTH_CODE_MISMATCH_COPY)).toBeDefined();
    });
    // A typo enables nothing: the only thing a correct code unlocks is this link.
    expect(screen.queryByRole('link', { name: FINISH_SETUP_LABEL })).toBeNull();
  });

  it('given the codes panel, when axe runs, then there are zero critical or serious violations', async () => {
    await showCodes();
    expect(await blockingViolations()).toStrictEqual([]);
  });
});
