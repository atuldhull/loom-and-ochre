import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import {
  ADMIN_SESSION_COOKIE,
  countLivePasskeys,
  countUsedRecoveryCodes,
  createOwnerLockedOutOfPasskeys,
  deleteOwner,
  readRecoveryAlertChannels,
} from './_admin-fixture';

/**
 * Phase 31d §6 / AC-1, AC-2, AC-4b — **the recovery path, END TO END**, in a real Chromium with a
 * CDP virtual authenticator.
 *
 * Google is seeded rather than driven, for the reason 31c gave: it needs real OIDC credentials,
 * which this build does not have and must not invent. Everything after Google is real — the
 * footer link, a PASTED code, a whole registration ceremony, the burned row, the two alert rows
 * and the banner on the page.
 *
 * **The `PRICE`-class refusal is proven in `tests/actions/admin-recovery.integration.test.ts`**,
 * not here: there is no price action in this build and there must not be a fixture endpoint on a
 * production origin just so a browser can watch it be refused (`SEC-227` — every endpoint is
 * enumerable). What the browser proves is what only a browser can: the ceremony, the paste and
 * the banner.
 */

const ADMIN_ORIGIN = 'http://localhost:3101';

async function addAuthenticator(page: Page): Promise<void> {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

async function signIn(context: BrowserContext, rawToken: string): Promise<void> {
  await context.addCookies([
    {
      name: ADMIN_SESSION_COOKIE,
      value: rawToken,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
    },
  ]);
}

test('Lost your passkey? → paste a code → register a new passkey → the banner is there', async ({
  page,
  context,
}) => {
  const owner = await createOwnerLockedOutOfPasskeys();
  const code = owner.codes[4] ?? '';

  try {
    await signIn(context, owner.rawToken);
    await page.goto('/signin');

    // ---- The quiet footer link (PAGE-ADM-01 section 4). --------------------------------------
    await page.getByRole('button', { name: 'Lost your passkey?' }).click();
    const field = page.getByLabel('Recovery code');
    await expect(field).toBeVisible();

    // ---- PASTE, not type (WCAG 3.3.8). She is reading it off a printed sheet. -----------------
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
      origin: ADMIN_ORIGIN,
    });
    await page.evaluate(async (value) => {
      await navigator.clipboard.writeText(value);
    }, code);
    await field.click();
    await page.keyboard.press('ControlOrMeta+V');
    await expect(field).toHaveValue(code);

    // ---- Redeem. Every session dies; a passkey-less one is minted; `/setup` is all it can do. --
    await page.getByRole('button', { name: 'Register a new passkey' }).click();
    await expect(page).toHaveURL(`${ADMIN_ORIGIN}/setup`);

    expect(await countUsedRecoveryCodes(owner.adminUserId)).toBe(1);
    // Canon §13.4: an email AND a phone call. `AlertEvent.channel` holds one, so there are two
    // rows — the gap this phase flags rather than resolves.
    expect(await readRecoveryAlertChannels(owner.adminUserId)).toStrictEqual([
      'EMAIL',
      'PHONE_CALL',
    ]);

    // ---- A NEW passkey, which is the one thing this session may do (SEC-ADM-06). --------------
    await addAuthenticator(page);
    await page.getByLabel('Device name').fill('My new phone');
    const finished = page.waitForResponse((response) =>
      response.url().includes('/api/admin/passkey/registration/finish'),
    );
    await page
      .getByRole('button', { name: /Add a second passkey|Add this device as a passkey/ })
      .click();
    const response = await finished;
    // The body is in the failure message when this ever goes red — a ceremony that failed for an
    // unnamed reason is the hardest thing in this suite to diagnose from a screenshot. On the
    // SUCCESS path the client navigates immediately, and Chromium then has no buffer left to hand
    // back, so a missing body is a fact about the browser rather than about the ceremony.
    const body = await response.text().catch(() => '<body dropped: the page navigated>');
    expect(response.status(), body).toBe(200);

    await expect
      .poll(async () => countLivePasskeys(owner.adminUserId), { timeout: 20_000 })
      .toBe(3);

    // ---- The cool-down banner, on the Console page this build has. ----------------------------
    await page.goto('/settings/security');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Security');
    await expect(
      page.getByText(
        /You signed in with a recovery code\. Prices, deletions, refunds and settings are locked until /,
      ),
    ).toBeVisible();

    // ---- The same code cannot be reused, straight at the endpoint with no button involved. ----
    const reuse = await page.evaluate(async (value) => {
      const response = await fetch('/api/admin/recovery/redeem', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: value }),
      });
      return { status: response.status, body: (await response.json()) as unknown };
    }, code);

    expect(reuse.status).toBe(400);
    expect(reuse.body).toMatchObject({ error: 'RECOVERY_CODE_MISMATCH' });
    expect(await countUsedRecoveryCodes(owner.adminUserId)).toBe(1);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});
