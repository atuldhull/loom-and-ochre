import type { BrowserContext, Page } from '@playwright/test';
import { newId } from '@repo/core';
import { db } from '@repo/db';
import { sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { ADMIN_SESSION_COOKIE } from './_admin-fixture';

/**
 * The phase-34a Console shell E2E fixture: an active owner who is fully ADMITTED — two passkeys,
 * acknowledged recovery codes, and a session carrying BOTH factors, so `deriveMode` makes her
 * `OWNER_CONSOLE` and the `(console)` gate renders the shell. (`_admin-fixture`'s owners are
 * Google-only, which the shell gate correctly refuses.)
 *
 * Same pattern as `admin-security-surface.spec.ts`: rows written straight to Postgres, the raw
 * token dropped into a `__Host-` cookie, and the browser takes it from there.
 */

export const ADMIN_ORIGIN = 'http://localhost:3101';
export const PHONE = { width: 360, height: 780 };

/** axe-core from the workspace root, injected into the page — the engine the jsdom specs use. */
export const AXE_SOURCE = fs.readFileSync(
  path.resolve(import.meta.dirname, '../../../node_modules/axe-core/axe.min.js'),
  'utf8',
);

type AxeResults = { violations: { id: string; help: string; impact: string | null }[] };

/** The critical and serious violations on the page as it stands. Empty is the bar (AC-5). */
export async function seriousViolations(page: Page): Promise<string[]> {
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

export type AdmittedOwner = { readonly adminUserId: string; readonly rawToken: string };

/** An active owner, setup complete, with a BOTH-FACTOR session — the shell admits her. */
export async function setUpAdmittedOwner(): Promise<AdmittedOwner> {
  const adminUserId = newId();
  const rawToken = randomBytes(32).toString('base64url');
  await db.execute(sql`
    INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive",
                             "recoveryCodesAcknowledgedAt")
    VALUES (${adminUserId}, ${`e2e-${adminUserId}`}, ${`${adminUserId}@example.test`},
            ${'Aarti (e2e)'}, ${true}, now())
  `);
  for (let index = 0; index < 2; index += 1) {
    await db.execute(sql`
      INSERT INTO "AdminCredential" ("id", "adminUserId", "credentialId", "publicKey", "signCount",
                                     "deviceLabel", "lastUsedAt")
      VALUES (${newId()}, ${adminUserId}, ${randomBytes(32).toString('base64url')}, ${'e2e-pk'},
              ${0}, ${`Passkey ${String(index + 1)}`}, now())
    `);
  }
  await db.execute(sql`
    INSERT INTO "Session" ("id", "subjectType", "subjectId", "tokenHash", "mode", "factorsJson",
                           "ip", "userAgent", "city", "expiresAt", "lastSeenAt")
    VALUES (${newId()}, ${'ADMIN'}, ${adminUserId}, ${hashToken(rawToken)}, ${'OWNER_CONSOLE'},
            ${JSON.stringify({ google: true, passkey: true, stepUpAt: {} })}::jsonb,
            ${'203.0.113.10'}, ${'Chrome on Android'}, ${'Jaipur'},
            ${new Date(Date.now() + 8 * 3600_000).toISOString()}, ${new Date().toISOString()})
  `);
  return { adminUserId, rawToken };
}

/** Drop the admitted owner's `__Host-` cookie into the browser context. */
export async function signIn(context: BrowserContext, rawToken: string): Promise<void> {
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

/** Flip the GLOBAL `maintenanceMode` `Setting`, returning it to its prior value afterwards. */
export async function setMaintenanceMode(on: boolean): Promise<void> {
  await db.execute(sql`
    UPDATE "Setting" SET "valueJson" = ${JSON.stringify(on)}::jsonb
    WHERE "scope" = 'GLOBAL' AND "key" = 'maintenanceMode'
  `);
}
