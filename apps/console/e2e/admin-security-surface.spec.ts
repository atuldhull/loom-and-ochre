import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { newId } from '@repo/core';
import { db, dbUnpooled } from '@repo/db';
import { sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { ADMIN_SESSION_COOKIE, deleteOwner } from './_admin-fixture';

/**
 * Phase 31d — **`/settings/security`, in a real browser** (AC-4, AC-4b, AC-5, AC-6, AC-6b, AC-9).
 *
 * `tests/console/settings-security-page.test.tsx` renders the same two views under jsdom, which
 * proves the labels and the DOM but reports `incomplete` for **colour contrast** and **target
 * size** — the two axe rules that need layout — and cannot answer the questions that are about
 * ROUTING at all: does `/security` 404, is there anything else under `/settings`, does
 * `/settings/security` redirect rather than 404 without a session, and is a revoked session dead
 * on its NEXT request rather than at cookie expiry.
 *
 * So this file drives the PRODUCTION build (`next start`, never Turbopack dev) at **360 px**,
 * because the stolen thing may be the laptop.
 */

const ADMIN_ORIGIN = 'http://localhost:3101';
const PHONE = { width: 360, height: 780 };

/** axe-core from the workspace root, injected into the page. Same engine the jsdom specs use. */
const AXE_SOURCE = fs.readFileSync(
  path.resolve(import.meta.dirname, '../../../node_modules/axe-core/axe.min.js'),
  'utf8',
);

type AxeResults = { violations: { id: string; help: string; impact: string | null }[] };

/** The critical and serious violations on the page as it currently stands. Empty is the bar. */
async function seriousViolations(page: Page): Promise<string[]> {
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async () => {
    const runner = (window as unknown as { axe: { run: (o: unknown) => Promise<AxeResults> } }).axe;
    const results = await runner.run({
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
    return results.violations
      .filter((violation) => violation.impact === 'critical' || violation.impact === 'serious')
      .map((violation) => `${violation.id}: ${violation.help}`);
  });
}

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

/** One live, fully-authenticated admin session. The raw token is what the cookie carries. */
async function makeSession(adminUserId: string, city: string | null): Promise<string> {
  const rawToken = randomBytes(32).toString('base64url');
  await db.execute(sql`
    INSERT INTO "Session" ("id", "subjectType", "subjectId", "tokenHash", "mode", "factorsJson",
                           "ip", "userAgent", "city", "expiresAt", "lastSeenAt")
    VALUES (${newId()}, ${'ADMIN'}, ${adminUserId}, ${hashToken(rawToken)}, ${'OWNER_CONSOLE'},
            ${JSON.stringify({ google: true, passkey: true, stepUpAt: {} })}::jsonb,
            ${'203.0.113.10'}, ${'Chrome on Android'}, ${city},
            ${new Date(Date.now() + 8 * 3600_000).toISOString()}, ${new Date().toISOString()})
  `);
  return rawToken;
}

/**
 * An active owner with acknowledged codes and `passkeys` live credentials.
 *
 * The credential ids are real-shaped base64url, not readable placeholders: the browser
 * base64url-DECODES every `excludeCredentials` entry, so a friendly string breaks ceremonies for
 * a reason that has nothing to do with the product.
 */
async function setUpOwner(passkeys: number): Promise<{ adminUserId: string; rawToken: string }> {
  const adminUserId = newId();
  await db.execute(sql`
    INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive",
                             "recoveryCodesAcknowledgedAt")
    VALUES (${adminUserId}, ${`e2e-${adminUserId}`}, ${`${adminUserId}@example.test`},
            ${'Aarti (e2e)'}, ${true}, now())
  `);
  for (let index = 0; index < passkeys; index += 1) {
    await db.execute(sql`
      INSERT INTO "AdminCredential" ("id", "adminUserId", "credentialId", "publicKey", "signCount",
                                     "deviceLabel", "lastUsedAt")
      VALUES (${newId()}, ${adminUserId}, ${randomBytes(32).toString('base64url')}, ${'e2e-pk'},
              ${0}, ${`Passkey ${String(index + 1)}`}, now())
    `);
  }
  return { adminUserId, rawToken: await makeSession(adminUserId, 'Jaipur') };
}

async function signIn(context: BrowserContext, rawToken: string): Promise<void> {
  await context.addCookies([
    {
      name: ADMIN_SESSION_COOKIE,
      value: rawToken,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
      // `__Host-` demands `Secure`; Chromium treats `localhost` as trustworthy.
      secure: true,
      sameSite: 'Strict',
    },
  ]);
}

test('AC-6b — /security does not exist, and nothing else exists under /settings', async ({
  request,
}) => {
  for (const route of ['/security', '/settings', '/settings/index', '/settings/passkeys']) {
    const response = await request.get(route, { failOnStatusCode: false });
    expect(response.status(), route).toBe(404);
  }
});

test('AC-6b — /settings/security without a session REDIRECTS; it never invents a third shape', async ({
  request,
}) => {
  // `SEC-236`: it joined `isReactPath()` for the nonce, so a 404 served at this path would be
  // distinguishable from every other 404 on the origin. It redirects instead.
  const response = await request.get('/settings/security', {
    failOnStatusCode: false,
    maxRedirects: 0,
  });
  expect(response.status()).toBe(307);
  expect(response.headers()['location']).toContain('/signin');
});

test('AC-6 / AC-9 — the device list at 360 px, with zero critical or serious axe violations', async ({
  page,
  context,
}) => {
  const owner = await setUpOwner(2);
  // A second device, with no city — the honest blank `SEC-230` has to render.
  await makeSession(owner.adminUserId, null);
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);
    await page.goto('/settings/security');

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Security');
    // The passkey list: label, created, last used (`SEC-217`).
    await expect(page.getByText('Passkey 1', { exact: false }).first()).toBeVisible();
    await expect(page.getByText(/^Added: /).first()).toBeVisible();
    await expect(page.getByText(/^Last used: /).first()).toBeVisible();
    // The device list: device, IP, approximate city, first seen, last seen (`SEC-230`).
    await expect(page.getByText('Chrome on Android').first()).toBeVisible();
    await expect(page.getByText(/203\.0\.113\.10/).first()).toBeVisible();
    await expect(page.getByText(/Jaipur/).first()).toBeVisible();
    await expect(page.getByText(/Unknown city/).first()).toBeVisible();
    await expect(page.getByText(/^First seen: /).first()).toBeVisible();
    await expect(page.getByText(/^Last seen: /).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out everywhere' })).toBeVisible();

    // Nothing overflows the phone: one column, no sideways scroll.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    expect(await seriousViolations(page)).toStrictEqual([]);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-9 — /signin with the recovery panel open has zero critical or serious axe violations', async ({
  page,
  context,
}) => {
  // The panel belongs to state 2 of `PAGE-ADM-01` — Google done, passkey not — because a code is
  // a SECOND factor and there is nothing to compare it against without the Google session.
  const owner = await setUpOwner(2);
  try {
    await dbUnpooled.execute(sql`
      UPDATE "Session"
      SET "factorsJson" = ${JSON.stringify({ google: true, passkey: false, stepUpAt: {} })}::jsonb
      WHERE "subjectId" = ${owner.adminUserId}
    `);
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);
    await page.goto('/signin');

    await page.getByRole('button', { name: 'Lost your passkey?' }).click();
    await expect(page.getByLabel('Recovery code')).toBeVisible();

    expect(await seriousViolations(page)).toStrictEqual([]);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-5 — a revoked session is unauthenticated on its NEXT request, not at cookie expiry', async ({
  page,
  context,
  browser,
}) => {
  const owner = await setUpOwner(2);
  const victimToken = await makeSession(owner.adminUserId, 'Delhi');
  try {
    // The laptop she no longer has.
    const stolen = await browser.newContext();
    await signIn(stolen, victimToken);
    const stolenPage = await stolen.newPage();
    await stolenPage.goto('/settings/security');
    await expect(stolenPage.getByRole('heading', { level: 1 })).toHaveText('Security');

    // Her phone.
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);
    await page.goto('/settings/security');
    const victim = (
      await db.execute(
        sql`SELECT "id" FROM "Session" WHERE "subjectId" = ${owner.adminUserId}
            AND "tokenHash" = ${hashToken(victimToken)}`,
      )
    ).rows[0] as { id: string };

    const revoked = await page.evaluate(async (sessionId) => {
      const response = await fetch('/api/admin/session/revoke', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      return response.status;
    }, victim.id);
    expect(revoked).toBe(200);

    await stolenPage.goto('/settings/security');
    await expect(stolenPage).toHaveURL(`${ADMIN_ORIGIN}/signin`);
    await stolen.close();
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-4b — one passkey left: the banner is on every Console page she can reach', async ({
  page,
  context,
}) => {
  const owner = await setUpOwner(1);
  try {
    await signIn(context, owner.rawToken);
    await page.setViewportSize(PHONE);

    /*
     * **THE DOCUMENT CONFLICT, VISIBLE IN A REDIRECT (reported, not resolved).** `AC-02.3`
     * [MUST] says the one-passkey-left state "blocks nothing"; `ADM-021` [MUST] walls the whole
     * Console while `passkeyCount < 2`, and 31a's kernel implements that literally. So today
     * `/settings/security` sends her to `/setup` — and the banner, which lives in the ROOT
     * layout, is on that page too, which is what "every Console page" actually means here.
     */
    await page.goto('/settings/security');
    await expect(page).toHaveURL(`${ADMIN_ORIGIN}/setup`);
    await expect(page.getByText('You have one passkey left. Add another.')).toBeVisible();

    // And on the Console root, by the same layout.
    await page.goto('/setup');
    await expect(page.getByText('You have one passkey left. Add another.')).toBeVisible();
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});

test('AC-4 — the last passkey survives a request aimed straight at the endpoint', async ({
  page,
  context,
}) => {
  const owner = await setUpOwner(1);
  try {
    await signIn(context, owner.rawToken);
    // A FRESH `CREDENTIAL` step-up, so a refusal below cannot be the step-up refusing instead.
    await dbUnpooled.execute(sql`
      UPDATE "Session"
      SET "factorsJson" = jsonb_set("factorsJson", '{stepUpAt,CREDENTIAL}', to_jsonb(now()))
      WHERE "subjectId" = ${owner.adminUserId}
    `);
    const credential = (
      await db.execute(
        sql`SELECT "id" FROM "AdminCredential" WHERE "adminUserId" = ${owner.adminUserId}`,
      )
    ).rows[0] as { id: string };

    await page.goto('/settings/security');
    const status = await page.evaluate(async (credentialId) => {
      const response = await fetch('/api/admin/credential/revoke', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ credentialId }),
      });
      return response.status;
    }, credential.id);

    /*
     * **THE DOCUMENT CONFLICT, VISIBLE IN A STATUS CODE (reported, not resolved).** `ADM-021`
     * [MUST] walls every mutation while `passkeyCount < 2`, so today this is the gate's opaque
     * 404. `AC-02.3` [MUST] says the one-passkey-left state blocks nothing, and the day that wall
     * is relaxed the same request becomes the action's own `LAST_PASSKEY` 400 with AC-02.4's
     * sentence (`tests/actions/admin-credential.test.ts` pins that rule directly). Either way the
     * criterion that matters holds: the last passkey is still there.
     */
    expect([400, 404]).toContain(status);
    const live = await db.execute(
      sql`SELECT count(*)::int AS "count" FROM "AdminCredential"
          WHERE "adminUserId" = ${owner.adminUserId} AND "revokedAt" IS NULL`,
    );
    expect((live.rows[0] as { count: number }).count).toBe(1);
  } finally {
    await deleteOwner(owner.adminUserId);
  }
});
