import { listActions, type Tx } from '@repo/core/actions';
import { buildStudioJsonLd, serializeJsonLd } from '@repo/core';
import { settingsRepository, STUDIO_PROFILE_KEYS } from '@repo/db/repositories/settings';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  updateStudioProfile,
  STUDIO_PROFILE_ENTITY_ID,
  __setStudioProfileTransactionForTests,
} from '../../apps/console/src/actions/studio-profile';
import { env } from '../../apps/console/src/env';
import { consoleDatabase } from '../../apps/console/src/server/database';
import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 34f §3 — `studioProfile.update`, against a REAL Postgres. The identity `Setting` rows are
 * shared and seeded, so every test SNAPSHOTS the nine rows in `beforeEach` and RESTORES them in
 * `afterEach` (value + version + soft-delete) — a contaminating test bit earlier phases, and this
 * one must not join them. `AuditLog` rows are actor-scoped to a fresh admin per test, so they need
 * no cleanup (the ledger is append-only anyway).
 */

const USER_AGENT = 'StudioProfileTest/1.0';

let adminUserId: string;
let clientIp: string;

type Snapshot = Map<
  string,
  { valueJson: unknown; version: number; deletedAt: string | null; updatedBy: string | null }
>;

async function snapshotProfile(): Promise<Snapshot> {
  const result = await consoleDatabase.dbUnpooled.execute(sql`
    SELECT "key", "valueJson", "version", "deletedAt", "updatedBy"
    FROM "Setting"
    WHERE "scope" = 'GLOBAL' AND "key" IN (${sql.join(
      STUDIO_PROFILE_KEYS.map((key) => sql`${key}`),
      sql`, `,
    )})
  `);
  const snap: Snapshot = new Map();
  for (const row of result.rows as {
    key: string;
    valueJson: unknown;
    version: number | string;
    deletedAt: string | null;
    updatedBy: string | null;
  }[]) {
    snap.set(row.key, {
      valueJson: row.valueJson,
      version: typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
      deletedAt: row.deletedAt,
      updatedBy: row.updatedBy,
    });
  }
  return snap;
}

async function restoreProfile(snap: Snapshot): Promise<void> {
  // `updatedBy` is restored too — the action sets it to the (about-to-be-deleted) test admin, and
  // `fk_setting_updated_by` would block deleting that admin if the row still pointed at it.
  for (const [key, row] of snap) {
    await consoleDatabase.dbUnpooled.execute(sql`
      UPDATE "Setting"
      SET "valueJson" = ${JSON.stringify(row.valueJson ?? null)}::jsonb,
          "version" = ${row.version},
          "deletedAt" = ${row.deletedAt},
          "deletedBy" = NULL,
          "deleteReason" = NULL,
          "updatedBy" = ${row.updatedBy}
      WHERE "scope" = 'GLOBAL' AND "key" = ${key}
    `);
  }
  // A key that had NO row before the test (e.g. `instagramHandle`, deliberately unseeded) is
  // INSERTED by the action. Restoring means removing it again — otherwise the row leaks into later
  // tests (settings-seed counts the GLOBAL keys) and its `updatedBy` blocks deleting the test admin.
  const created = STUDIO_PROFILE_KEYS.filter((key) => !snap.has(key));
  if (created.length > 0) {
    await consoleDatabase.dbUnpooled.execute(sql`
      DELETE FROM "Setting"
      WHERE "scope" = 'GLOBAL' AND "key" IN (${sql.join(
        created.map((key) => sql`${key}`),
        sql`, `,
      )})
    `);
  }
}

let snapshot: Snapshot;

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
  snapshot = await snapshotProfile();
});

afterEach(async () => {
  __setStudioProfileTransactionForTests(null);
  await restoreProfile(snapshot);
  await deleteAdminFixtures(adminUserId);
});

afterAll(async () => {
  await closeConsolePools();
});

/** A fully-authenticated session with a SETTINGS step-up recorded at `stepUpAt` (default: fresh). */
async function session(stepUpAt: Date | null = new Date()): Promise<string> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: {
      google: true,
      passkey: true,
      stepUpAt: stepUpAt === null ? {} : { SETTINGS: stepUpAt.toISOString() },
    },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

function requestFor(rawToken: string | null) {
  return {
    origin: env.ADMIN_ORIGIN,
    cookieHeader: rawToken === null ? null : cookieHeader(rawToken),
    ip: clientIp,
    userAgent: USER_AGENT,
  };
}

async function currentVersion(): Promise<number> {
  return (await settingsRepository.readStudioProfile()).version;
}

function payload(over: Record<string, unknown>, expectedVersion: number): Record<string, unknown> {
  return {
    reason: 'Filling in my studio details.',
    idempotencyKey: `sp-${adminUserId}-${Math.random().toString(36).slice(2)}`,
    expectedVersion,
    ...over,
  };
}

async function auditRowsForActor(): Promise<
  { action: string; beforeJson: unknown; afterJson: unknown; entityId: string; entityType: string }[]
> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT "action", "beforeJson", "afterJson", "entityId", "entityType"
    FROM "AuditLog" WHERE "actorId" = ${adminUserId} AND "action" = 'studioProfile.update'
  `);
  return result.rows as { action: string; beforeJson: unknown; afterJson: unknown; entityId: string; entityType: string }[];
}

describe('the registry entry (§3, AC 3)', () => {
  it('appears in listActions() guarded, reasonRequired, SETTINGS step-up, settings.write, Console-only', () => {
    const action = listActions().find((a) => a.id === 'studioProfile.update');
    expect(action).toBeDefined();
    expect(action?.guarded).toBe(true);
    expect(action?.reasonRequired).toBe(true);
    expect(action?.stepUpClass).toBe('SETTINGS');
    expect(action?.capability).toBe('settings.write');
    expect(action?.versioned).toBe(true);
    expect(action?.undoable).toBe(true);
    expect(action?.auditEntity).toBe('Setting');
    // Console-only: settings.write is OWNER_CONSOLE on disk (SM-11), so studio is false (reported).
    expect(action?.studio).toBe(false);
  });
});

describe('the happy path (§3, AC 3/AC 4)', () => {
  it('writes every changed key, ONE AuditLog row with a per-key old→new diff, and bumps the version', async () => {
    const rawToken = await session();
    const before = await currentVersion();

    const result = await updateStudioProfile(
      payload({ artisanName: 'Preeti Test', instagramHandle: '@preeti.test' }, before),
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);

    // The reader — the exact functions the public pages call — reflects the change.
    expect(await settingsRepository.getArtisanName()).toBe('Preeti Test');
    expect(await settingsRepository.getInstagramHandle()).toBe('preeti.test'); // normalised, bare

    // EXACTLY ONE ledger row, its diff is per-key old→new — never the whole profile.
    const audits = await auditRowsForActor();
    expect(audits).toHaveLength(1);
    expect(audits[0]?.entityType).toBe('Setting');
    expect(audits[0]?.entityId).toBe(STUDIO_PROFILE_ENTITY_ID);
    const after = audits[0]?.afterJson as Record<string, unknown>;
    const beforeJson = audits[0]?.beforeJson as Record<string, unknown>;
    expect(Object.keys(after).sort()).toStrictEqual(['artisanName', 'instagramHandle']);
    expect(after.artisanName).toBe('Preeti Test');
    expect(after.instagramHandle).toBe('preeti.test');
    // The old values are recorded, and it is not a whole-profile blob (no studioEmail etc.).
    expect(Object.keys(beforeJson).sort()).toStrictEqual(['artisanName', 'instagramHandle']);

    // The aggregate version rose by exactly the number of changed keys.
    if (result.ok) expect(result.entity.version).toBe(before + 2);
  });
});

describe('the payload is forged until Zod says otherwise (§3)', () => {
  it('rejects an UNKNOWN key and writes nothing (INVALID_INPUT)', async () => {
    const rawToken = await session();
    const before = await currentVersion();
    const result = await updateStudioProfile(
      payload({ artisanName: 'Should Not Save', notAKey: 'x' }, before),
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
    expect((await auditRowsForActor())).toHaveLength(0);
  });

  it('rejects an EMPTY patch — there is nothing to audit (PROFILE_UNCHANGED)', async () => {
    const rawToken = await session();
    const before = await currentVersion();
    const result = await updateStudioProfile(payload({}, before), requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PROFILE_UNCHANGED');
  });

  it('rejects a NO-OP patch (resubmitting the current name changes nothing)', async () => {
    const rawToken = await session();
    const current = await settingsRepository.getArtisanName();
    const before = await currentVersion();
    const result = await updateStudioProfile(
      payload({ artisanName: current ?? 'Aarti' }, before),
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PROFILE_UNCHANGED');
  });
});

describe('optimistic concurrency across the nine rows (AC 7)', () => {
  it('a stale expectedVersion is refused STALE_VERSION, never a silent overwrite', async () => {
    const rawToken = await session();
    const before = await currentVersion();
    const result = await updateStudioProfile(
      payload({ artisanName: 'Racing Name' }, before + 5),
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('STALE_VERSION');
      if (result.code === 'STALE_VERSION') {
        expect(result.current.version).toBe(before);
      }
    }
    // Nothing was written.
    expect(await auditRowsForActor()).toHaveLength(0);
  });
});

describe('server-side authz (§3, AC 8)', () => {
  it('an unauthenticated call is refused NOT_PERMITTED and writes nothing', async () => {
    const before = await currentVersion();
    const result = await updateStudioProfile(
      payload({ artisanName: 'Anon' }, before),
      requestFor(null),
    );
    expect(result).toStrictEqual({ ok: false, code: 'NOT_PERMITTED', message: "You can't do that." });
  });

  it('a session with GOOGLE but no PASSKEY factor is refused and the refusal is audited', async () => {
    const { rawToken } = await insertAdminSession({
      adminUserId,
      factorsJson: { google: true, passkey: false, stepUpAt: {} },
      ip: clientIp,
      userAgent: USER_AGENT,
    });
    const before = await currentVersion();
    const result = await updateStudioProfile(
      payload({ artisanName: 'Half Auth' }, before),
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
    // Authenticated-but-denied is HISTORY: one denial row for this actor (SEC-228).
    const denials = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "AuditLog" WHERE "actorId" = ${adminUserId} AND "action" = 'admin.actionDenied'`,
    );
    expect((denials.rows[0] as { n: number }).n).toBeGreaterThan(0);
  });

  it('a stale SETTINGS step-up is refused STEP_UP_REQUIRED (guarded)', async () => {
    const rawToken = await session(new Date(Date.now() - 30 * 60_000));
    const before = await currentVersion();
    const result = await updateStudioProfile(
      payload({ artisanName: 'Stale Stepup' }, before),
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('STEP_UP_REQUIRED');
  });
});

describe('the reader (§3)', () => {
  it('studioProfile() throws SETTING_MISSING when a REQUIRED key is soft-deleted', async () => {
    await consoleDatabase.dbUnpooled.execute(
      sql`UPDATE "Setting" SET "deletedAt" = now() WHERE "scope" = 'GLOBAL' AND "key" = 'studioEmail'`,
    );
    await expect(settingsRepository.studioProfile()).rejects.toThrow(/SETTING_MISSING/);
  });

  it('an OPTIONAL key missing reads as null; a soft-deleted row is absent', async () => {
    await consoleDatabase.dbUnpooled.execute(
      sql`UPDATE "Setting" SET "deletedAt" = now() WHERE "scope" = 'GLOBAL' AND "key" = 'whatsappNumber'`,
    );
    const draft = await settingsRepository.readStudioProfile();
    expect(draft.values.whatsappNumber).toBeNull();
    expect(draft.missingRequired).not.toContain('whatsappNumber');
  });
});

describe('end to end — the public loop closes (AC 5, AC 6)', () => {
  it('changing artisanName shows in the /studio heading source AND the Person JSON-LD', async () => {
    const rawToken = await session();
    const before = await currentVersion();
    await updateStudioProfile(payload({ artisanName: 'Preeti Loop' }, before), requestFor(rawToken));

    // /studio's heading is `settingsRepository.getArtisanName()`, and the same value feeds the
    // Person node — assert the exact functions the page uses.
    const heading = await settingsRepository.getArtisanName();
    expect(heading).toBe('Preeti Loop');
    const jsonLd = serializeJsonLd(
      buildStudioJsonLd({
        brandName: 'Test Brand',
        siteUrl: 'https://example.test',
        artisanName: heading ?? 'The studio',
        pageName: 'Studio',
        description: null,
        portraitUrl: null,
        instagramUrl: null,
        pressUrls: [],
        knowsAbout: [],
      }),
    );
    expect(jsonLd).toContain('Preeti Loop');
  });

  it('clearing instagramHandle removes it from the JSON-LD sameAs entirely (no empty, no #)', async () => {
    // Ensure a handle is set first, then clear it.
    let rawToken = await session();
    let before = await currentVersion();
    await updateStudioProfile(payload({ instagramHandle: 'somehandle' }, before), requestFor(rawToken));
    expect(await settingsRepository.getInstagramHandle()).toBe('somehandle');

    rawToken = await session();
    before = await currentVersion();
    const cleared = await updateStudioProfile(
      payload({ instagramHandle: '' }, before),
      requestFor(rawToken),
    );
    expect(cleared.ok).toBe(true);

    const handle = await settingsRepository.getInstagramHandle();
    expect(handle).toBeNull();
    const jsonLd = serializeJsonLd(
      buildStudioJsonLd({
        brandName: 'Test Brand',
        siteUrl: 'https://example.test',
        artisanName: 'The studio',
        pageName: 'Studio',
        description: null,
        portraitUrl: null,
        instagramUrl: handle === null ? null : `https://www.instagram.com/${handle}/`,
        pressUrls: [],
        knowsAbout: [],
      }),
    );
    expect(jsonLd).not.toContain('instagram.com');
    expect(jsonLd).not.toContain('sameAs');
  });
});

describe('audit-in-the-same-transaction (§3, canon §6 rule 8)', () => {
  it('a forced AuditLog write failure ROLLS BACK the setting write — nothing changes', async () => {
    const originalName = await settingsRepository.getArtisanName();

    // The transaction seam: run the real tx, but make the AuditLog INSERT throw.
    __setStudioProfileTransactionForTests((run) =>
      consoleDatabase.dbUnpooled.transaction((tx) => run(auditFailingTx(tx))),
    );

    const rawToken = await session();
    const before = await currentVersion();
    await expect(
      updateStudioProfile(payload({ artisanName: 'Rolled Back' }, before), requestFor(rawToken)),
    ).rejects.toThrow();

    __setStudioProfileTransactionForTests(null);

    // The setting write went with the failed audit row — the name is unchanged.
    expect(await settingsRepository.getArtisanName()).toBe(originalName);
  });
});

/** The SQL text of a Drizzle query, joined from its string chunks (test-only introspection). */
function sqlText(query: unknown): string {
  const chunks = (query as { queryChunks?: unknown[] } | null)?.queryChunks;
  if (!Array.isArray(chunks)) return '';
  let text = '';
  for (const chunk of chunks) {
    const value = (chunk as { value?: unknown }).value;
    if (typeof value === 'string') text += value;
    else if (Array.isArray(value)) text += value.filter((v) => typeof v === 'string').join('');
  }
  return text;
}

/** A tx wrapper whose `execute` throws on the `INSERT INTO "AuditLog"` — and only that. */
function auditFailingTx(tx: Tx): Tx {
  return new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return (query: unknown) =>
          /INSERT\s+INTO\s+"AuditLog"/i.test(sqlText(query))
            ? Promise.reject(new Error('forced AuditLog write failure'))
            : target.execute(query);
      }
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
}
