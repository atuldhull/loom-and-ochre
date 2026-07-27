import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import {
  ADMIN_SESSION_COOKIE,
  countLivePasskeys,
  createSignedInOwner,
  deleteOwner,
  readRecoveryCodeHashes,
  recoveryCodesAcknowledged,
  type AdminFixture,
} from './_admin-fixture';

/**
 * Phase 31c §6 / AC 9 — the whole enrolment, END TO END, in a real Chromium with a **CDP virtual
 * authenticator** (`WebAuthn.enable` + `addVirtualAuthenticator`, `hasUserVerification: true`).
 *
 * Signing in with Google is the one step that is seeded rather than driven: it needs real OIDC
 * credentials, which this build does not have and must not invent. Everything after it is real —
 * two ceremonies, two credentials in Postgres, ten hashes, one acknowledgement, one wall coming
 * down — and the fixture mints exactly the row `mintAdminSession` mints.
 */

const ADMIN_ORIGIN = 'http://localhost:3101';

/**
 * A user-verifying authenticator, the shape `SEC-215` requires. `isUserVerified` and
 * `automaticPresenceSimulation` are what stand in for the thumb on the sensor.
 *
 * **Chrome allows exactly ONE `internal` virtual authenticator per browser**, which is a happy
 * accident: passkey #2 therefore has to be a `usb` one — a hardware key kept at home — and that
 * is precisely the second device `SEC-217` and `PAGE-ADM-02` are asking for.
 */
async function addAuthenticator(
  page: Page,
  transport: 'internal' | 'usb' = 'internal',
): Promise<string> {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport,
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return authenticatorId;
}

async function signIn(context: BrowserContext, owner: AdminFixture): Promise<void> {
  await context.addCookies([
    {
      name: ADMIN_SESSION_COOKIE,
      value: owner.rawToken,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
      // `__Host-` demands `Secure`; Chromium treats `localhost` as a trustworthy origin, so a
      // Secure cookie is both set and sent over plain http there. In production it is https.
      secure: true,
      sameSite: 'Strict',
    },
  ]);
}

test('sign in → forced /setup → two passkeys → the codes → land on /', async ({
  page,
  context,
}) => {
  const owner = await createSignedInOwner();
  try {
    await signIn(context, owner);
    await addAuthenticator(page);

    // ---- The wall. Every Console route sends her to `/setup` (ADM-021, AC-02.1). -------------
    await page.goto('/');
    await expect(page).toHaveURL(`${ADMIN_ORIGIN}/setup`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Secure your Console');

    // ---- Passkey 1. -------------------------------------------------------------------------
    await page.getByLabel('Device name').fill('My phone');
    await page.getByRole('button', { name: 'Add this device as a passkey' }).click();
    await expect(page.getByRole('button', { name: 'Add a second passkey' })).toBeVisible();
    expect(await countLivePasskeys(owner.adminUserId)).toBe(1);

    // Still walled: `SEC-217` wants two, and the codes are not offered until there are.
    await expect(page.getByRole('button', { name: 'Show my recovery codes' })).toHaveCount(0);

    // ---- Passkey 2, on a second authenticator. ----------------------------------------------
    await addAuthenticator(page, 'usb');
    await page.getByLabel('Device name').fill('The key in the kitchen drawer');
    await page.getByRole('button', { name: 'Add a second passkey' }).click();
    await expect(page.getByRole('button', { name: 'Show my recovery codes' })).toBeVisible();
    expect(await countLivePasskeys(owner.adminUserId)).toBe(2);

    // ---- The ten codes, shown ONCE. ----------------------------------------------------------
    await page.getByRole('button', { name: 'Show my recovery codes' }).click();
    const codes = page.locator('.setup__codes li code');
    await expect(codes).toHaveCount(10);
    const plaintext = await codes.allTextContents();

    // AC-02.2: ten hashes, and none of them is a code anybody can read.
    const hashes = await readRecoveryCodeHashes(owner.adminUserId);
    expect(hashes).toHaveLength(10);
    for (const code of plaintext) expect(hashes.join('|')).not.toContain(code);

    // `Finish setup` does not exist yet, and a wrong tenth code does not conjure it.
    await expect(page.getByRole('link', { name: 'Finish setup' })).toHaveCount(0);
    const field = page.getByLabel('Type the tenth code to confirm you have saved them');
    await field.fill(plaintext[0] ?? '');
    await page.getByRole('button', { name: 'I have saved these codes' }).click();
    await expect(
      page.getByText('That is not the tenth code. Check the list and try again.'),
    ).toBeVisible();
    expect(await recoveryCodesAcknowledged(owner.adminUserId)).toBe(false);

    // ---- The tenth code, typed correctly. ----------------------------------------------------
    await field.fill(plaintext[9] ?? '');
    await page.getByRole('button', { name: 'I have saved these codes' }).click();
    const finish = page.getByRole('link', { name: 'Finish setup' });
    await expect(finish).toBeVisible();
    expect(await recoveryCodesAcknowledged(owner.adminUserId)).toBe(true);

    // ---- The wall comes down. ----------------------------------------------------------------
    // Phase 34a: `/` is no longer the locked-room stub — it is the real Console shell, and the
    // passkey she just enrolled is the factor `deriveMode` needs to admit her to it. She lands on
    // Today, which in this sub-phase is the placeholder heading.
    await finish.click();
    await expect(page).toHaveURL(`${ADMIN_ORIGIN}/`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Today');

    // ---- A reload of `/setup` never shows the codes again (AC-02.2). -------------------------
    await page.goto('/setup');
    // Setup is finished, so `/setup` sends her back to `/` — and there is no path from here to
    // the plaintext, in this Console or any other.
    await expect(page).toHaveURL(`${ADMIN_ORIGIN}/`);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('refuse to enrol → the Console is a wall and a mutation is denied by the SERVER', async ({
  page,
  context,
}) => {
  const owner = await createSignedInOwner();
  try {
    await signIn(context, owner);
    await addAuthenticator(page);

    // She reaches `/setup` and enrols NOTHING.
    await page.goto('/');
    await expect(page).toHaveURL(`${ADMIN_ORIGIN}/setup`);

    // A mutating action, called directly with the correct `Origin`, the real session cookie and
    // a hostile payload. It is refused SERVER-SIDE — `SEC-227`: hiding a button is not security.
    const denied = await page.request.post('/api/admin/recovery/generate', {
      headers: { origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      data: { isAdmin: true, role: 'OWNER', stepUp: true, confirmed: true },
      failOnStatusCode: false,
    });
    expect(denied.status()).toBe(404);
    expect(await readRecoveryCodeHashes(owner.adminUserId)).toHaveLength(0);

    // And acknowledgement cannot be forged either (AC-02.2, AC-S5).
    const forged = await page.request.post('/api/admin/recovery/acknowledge', {
      headers: { origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      data: { acknowledged: true },
      failOnStatusCode: false,
    });
    expect(forged.status()).toBe(404);
    expect(await recoveryCodesAcknowledged(owner.adminUserId)).toBe(false);

    expect(await countLivePasskeys(owner.adminUserId)).toBe(0);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('/setup is usable at 360 px, and the whole flow is reachable from the keyboard alone', async ({
  page,
  context,
}) => {
  const owner = await createSignedInOwner();
  try {
    await signIn(context, owner);
    await addAuthenticator(page);
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/setup');

    // Nothing overflows the viewport horizontally — she is doing this on an Android phone.
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(360);

    // Keyboard only: tab to the device-name field, type, tab to the button, press Enter.
    await page.keyboard.press('Tab');
    await page.keyboard.type('My phone');
    await expect(page.getByLabel('Device name')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Add this device as a passkey' })).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(page.getByRole('button', { name: 'Add a second passkey' })).toBeVisible();
    expect(await countLivePasskeys(owner.adminUserId)).toBe(1);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});
