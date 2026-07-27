import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GENERATE_NEW_CODES_LABEL,
  LAST_PASSKEY_COPY,
  LOST_PASSKEY_LINK_LABEL,
  ONE_PASSKEY_LEFT_COPY,
  RECOVERY_CODE_LABEL,
  REGISTER_NEW_PASSKEY_LABEL,
  REVOKE_PASSKEY_LABEL,
  SECURITY_FIRST_SEEN_LABEL,
  SECURITY_LAST_SEEN_LABEL,
  SECURITY_LAST_USED_LABEL,
  SIGN_OUT_EVERYWHERE_LABEL,
  SIGN_OUT_THIS_DEVICE_LABEL,
  formatCooldownInstant,
  recoveryCooldownBannerCopy,
  recoveryCooldownDenialCopy,
} from '../../apps/console/src/app/console-copy';
import { RecoveryPanel } from '../../apps/console/src/app/signin/recovery-panel';
import { SecurityView } from '../../apps/console/src/app/settings/security/security-view';
import { isReactPath } from '../../apps/console/src/server/security-headers';

/**
 * Phase 31d — `/settings/security` (§25.9) and `/signin`'s recovery panel, as screens
 * (AC-2, AC-4b, AC-6, AC-6b, AC-9).
 *
 * Both views are client components, so the properties that matter are provable without booting
 * Next or a browser: **the labels are the PRD's, verbatim**, both code fields are real labelled
 * inputs, **paste is never blocked** (WCAG 3.3.8), and there are zero critical/serious axe
 * violations. Colour contrast and target size have no meaning in jsdom and are checked by hand at
 * 360 px — §7 of the phase file walks that.
 */

const PASSKEYS = [
  {
    id: 'cred-1',
    label: 'My phone',
    createdAt: '2026-07-01T09:00:00.000Z',
    lastUsedAt: '2026-07-20T18:30:00.000Z',
  },
  {
    id: 'cred-2',
    label: 'The key in the kitchen drawer',
    createdAt: '2026-07-01T09:05:00.000Z',
    lastUsedAt: null,
  },
];

const SESSIONS = [
  {
    id: 'session-1',
    userAgent: 'Chrome on Android',
    ip: '203.0.113.10',
    city: 'Jaipur',
    firstSeenAt: '2026-07-21T08:00:00.000Z',
    lastSeenAt: '2026-07-21T09:12:00.000Z',
    isCurrent: true,
  },
  {
    id: 'session-2',
    userAgent: 'Safari on macOS',
    ip: '198.51.100.4',
    city: null,
    firstSeenAt: '2026-07-20T08:00:00.000Z',
    lastSeenAt: '2026-07-20T19:00:00.000Z',
    isCurrent: false,
  },
];

function securityMarkup(): string {
  return renderToStaticMarkup(
    <SecurityView
      brandName="Zzz Placeholder Studio"
      passkeys={PASSKEYS}
      sessions={SESSIONS}
      consoleRootPath="/"
    />,
  );
}

async function blockingViolations(): Promise<string[]> {
  const results = await axe.run(document.body, { resultTypes: ['violations'] });
  return results.violations
    .filter((violation) => violation.impact === 'critical' || violation.impact === 'serious')
    .map((violation) => violation.id);
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('/settings/security — the passkey list (AC-6, SEC-217)', () => {
  it('given two passkeys, when the page renders, then each shows its label, when it was added and when it was last used', () => {
    const markup = securityMarkup();

    expect(markup).toContain('My phone');
    expect(markup).toContain('The key in the kitchen drawer');
    expect(markup).toContain(SECURITY_LAST_USED_LABEL);
    // A passkey that has never asserted says so honestly rather than showing a blank.
    expect(markup).toContain('Not used yet');
  });

  it('given the last passkey, when the list renders, then its Revoke button is still there — the refusal is the SERVER’s', () => {
    render(
      <SecurityView
        brandName="Zzz Placeholder Studio"
        passkeys={[PASSKEYS[0] as (typeof PASSKEYS)[number]]}
        sessions={SESSIONS}
        consoleRootPath="/"
      />,
    );

    // AC-4: hiding the button is not security. The button exists; the action refuses.
    expect(screen.getAllByRole('button', { name: /Revoke/ })).toHaveLength(1);
    expect(REVOKE_PASSKEY_LABEL).toBe('Revoke');
    expect(LAST_PASSKEY_COPY).toBe('You cannot remove your last passkey. Add another one first.');
  });
});

describe('/settings/security — the device list (AC-6, SEC-230)', () => {
  it('given live sessions, when the page renders, then each shows browser, IP, city, first seen and last seen', () => {
    const markup = securityMarkup();

    expect(markup).toContain('Chrome on Android');
    expect(markup).toContain('203.0.113.10');
    expect(markup).toContain('Jaipur');
    // An unknown city is honestly blank-named, never guessed.
    expect(markup).toContain('Unknown city');
    expect(markup).toContain(SECURITY_FIRST_SEEN_LABEL);
    expect(markup).toContain(SECURITY_LAST_SEEN_LABEL);
  });

  it('given the list, when the controls are read, then §25.9’s exact labels are used', () => {
    render(
      <SecurityView
        brandName="Zzz Placeholder Studio"
        passkeys={PASSKEYS}
        sessions={SESSIONS}
        consoleRootPath="/"
      />,
    );

    expect(screen.getAllByRole('button', { name: /Sign out this device/ })).toHaveLength(2);
    expect(screen.getByRole('button', { name: SIGN_OUT_EVERYWHERE_LABEL })).toBeDefined();
    expect(screen.getByRole('button', { name: GENERATE_NEW_CODES_LABEL })).toBeDefined();
    expect(SIGN_OUT_THIS_DEVICE_LABEL).toBe('Sign out this device');
  });

  it('given the whole surface, when axe runs, then there are no critical or serious violations', async () => {
    document.body.innerHTML = securityMarkup();
    expect(await blockingViolations()).toStrictEqual([]);
  });
});

describe('/signin — the recovery panel (AC-1, PAGE-ADM-01)', () => {
  it('given the footer link, when it is pressed, then the panel opens with the PRD’s label and button', async () => {
    const user = userEvent.setup();
    render(<RecoveryPanel registrationPath="/setup" />);

    await user.click(screen.getByRole('button', { name: LOST_PASSKEY_LINK_LABEL }));

    const field = screen.getByLabelText(RECOVERY_CODE_LABEL);
    expect(field.getAttribute('autocomplete')).toBe('one-time-code');
    expect(screen.getByRole('button', { name: REGISTER_NEW_PASSKEY_LABEL })).toBeDefined();
  });

  it('given the recovery-code field, when a code is PASTED into it, then the paste lands (WCAG 3.3.8)', async () => {
    const user = userEvent.setup();
    render(<RecoveryPanel registrationPath="/setup" />);
    await user.click(screen.getByRole('button', { name: LOST_PASSKEY_LINK_LABEL }));

    const field = screen.getByLabelText(RECOVERY_CODE_LABEL);
    field.focus();
    await user.paste('0123-4567-89AB');

    expect((field as HTMLInputElement).value).toBe('0123-4567-89AB');
    // …and only then is the button live: a half-typed code cannot be submitted.
    expect(
      screen.getByRole('button', { name: REGISTER_NEW_PASSKEY_LABEL }).hasAttribute('disabled'),
    ).toBe(false);
  });

  it('given the panel open, when axe runs, then there are no critical or serious violations', async () => {
    const user = userEvent.setup();
    render(<RecoveryPanel registrationPath="/setup" />);
    await user.click(screen.getByRole('button', { name: LOST_PASSKEY_LINK_LABEL }));

    expect(await blockingViolations()).toStrictEqual([]);
  });
});

describe('the banner copy (AC-2, AC-4b)', () => {
  it('given an instant, when the cool-down banner is composed, then it reads exactly as the PRD prints it', () => {
    const until = new Date('2026-07-14T09:12:00.000Z');
    expect(formatCooldownInstant(until, 'UTC')).toBe('14 Jul, 09:12');
    expect(recoveryCooldownBannerCopy(until, 'UTC')).toBe(
      'You signed in with a recovery code. Prices, deletions, refunds and settings are locked until 14 Jul, 09:12.',
    );
    expect(recoveryCooldownDenialCopy(until, 'UTC')).toBe(
      'Locked until 14 Jul, 09:12 because a recovery code was used.',
    );
  });

  it('given AC-02.3, when the one-passkey banner is read, then it is verbatim', () => {
    expect(ONE_PASSKEY_LEFT_COPY).toBe('You have one passkey left. Add another.');
  });
});

describe('the route (AC-6b, SEC-236)', () => {
  it('given the header rule, when the paths are read, then /settings/security carries the nonce shape and /security does not exist', () => {
    expect(isReactPath('/settings/security')).toBe(true);
    // The three rendered pages, and NOTHING else — a third shape is forbidden.
    expect(isReactPath('/signin')).toBe(true);
    expect(isReactPath('/setup')).toBe(true);
    expect(isReactPath('/security')).toBe(false);
    expect(isReactPath('/settings')).toBe(false);
    expect(isReactPath('/settings/security/anything')).toBe(false);
  });
});
