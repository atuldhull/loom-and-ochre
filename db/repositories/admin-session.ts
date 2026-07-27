import { and, desc, eq, gt, isNull } from 'drizzle-orm';

import type { db } from '../client';
import { session } from '../schema/customer';

/**
 * The four statements the ADMIN session needs (phase 30d §2.1). SQL lives here; the crypto and
 * the three validity clocks live in `apps/console/src/server/session.ts`, which is the module
 * the phase's coverage gate is aimed at.
 *
 * **The raw token never reaches this file.** Every function below takes a SHA-256 hex digest or
 * a row id — `SELECT * FROM "Session" WHERE "tokenHash" = <the raw token>` must return zero rows
 * (phase 30d AC 4), and it cannot return one if the raw value is never passed in.
 *
 * THERE IS NO DEFAULT INSTANCE HERE, deliberately — the same reason as
 * `./admin-sign-in-attempt.ts`: `../client` binds itself to `@repo/env`, and the console must not
 * need the storefront's secrets to boot. The caller passes an executor built from its own env
 * parse. The `import type` above is erased at build time.
 */

/** A pooled drizzle client, or a test's transaction. `import type` — no runtime import. */
export type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>;

/**
 * What the console needs to know about a session row to decide whether it is still valid. It is
 * deliberately NOT the ORM row (canon §8): **no `tokenHash`** — nothing secret, ever.
 *
 * Phase 31b added `ip` and `userAgent`, because `SEC-232` makes them part of the decision: drift
 * is "the stored pair and the incoming pair both differ", and it cannot be evaluated without the
 * stored pair. They are the same two values the request itself already carries.
 *
 * Phase 31a added `factorsJson`, because it IS part of the decision: `evaluateAdminAction`'s
 * step 3 reads `factors.passkey` and its step 6 reads `factors.stepUpAt[class]`. It is a set of
 * booleans and timestamps — it carries no credential, and the WebAuthn challenge it can hold is
 * a single-use nonce, never a secret.
 */
export type AdminSessionRecord = {
  readonly sessionId: string;
  readonly adminUserId: string;
  readonly expiresAt: Date;
  readonly lastSeenAt: Date;
  readonly revokedAt: Date | null;
  readonly factorsJson: unknown;
  readonly ip: string;
  readonly userAgent: string;
  /** The coarse geo recorded at mint. Display and alert payloads only — never a decision. */
  readonly city: string | null;
};

/**
 * One row of `SEC-230`'s device list, as Aarti reads it: when it started, when it was last used,
 * and roughly where from. `tokenHash` is absent by construction — a device list that can show
 * you a session's token is a device list that can steal one.
 */
export type AdminDeviceRecord = {
  readonly sessionId: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
  readonly ip: string;
  readonly userAgent: string;
  readonly city: string | null;
};

/**
 * The columns 31b–31d may move on a live session. `tokenHash` is here because rotating the token
 * on a step-up is a session UPDATE, not a second session (§3 forbids a second session path).
 * `expiresAt` is absent deliberately: the absolute 8 h ceiling is written once, at mint, and
 * nothing may extend it (`SEC-230`).
 */
export type AdminSessionPatch = {
  readonly tokenHash?: string;
  readonly factorsJson?: Readonly<Record<string, unknown>>;
  readonly lastSeenAt?: Date;
  readonly ip?: string;
  readonly userAgent?: string;
  readonly city?: string | null;
  readonly revokedAt?: Date | null;
};

export type AdminSessionInsert = {
  readonly adminUserId: string;
  readonly tokenHash: string;
  readonly mode: string;
  readonly factorsJson: Readonly<Record<string, unknown>>;
  readonly ip: string;
  readonly userAgent: string;
  readonly expiresAt: Date;
  readonly lastSeenAt: Date;
  readonly city?: string | null;
};

export type AdminSessionStore = {
  /** Returns the new row's `id` — phase 31b's new-device `AlertEvent` payload needs it. */
  insert(row: AdminSessionInsert): Promise<string>;
  /** `null` when no live ADMIN row carries that digest. Never throws for a miss. */
  findByTokenHash(tokenHash: string): Promise<AdminSessionRecord | null>;
  /**
   * The same record by row id (phase 31c). The gate has already proven the caller holds this
   * session's cookie; the ceremonies then need its `factorsJson` back in order to move the
   * challenge and the factors on. It reads by id rather than re-hashing the token so that
   * nothing outside `server/session.ts` ever handles the raw token.
   */
  findById(sessionId: string): Promise<AdminSessionRecord | null>;
  /** The session touch. Moves `lastSeenAt` only — `expiresAt` is absolute (SEC-ADM-03). */
  touch(sessionId: string, seenAt: Date): Promise<void>;
  /** The general update (phase 31a §2.1). A no-op patch writes nothing. */
  update(sessionId: string, patch: AdminSessionPatch): Promise<void>;
  /** SEC-230's device list: unrevoked, unexpired ADMIN sessions, newest first. */
  listLive(adminUserId: string, now: Date): Promise<readonly AdminDeviceRecord[]>;
  revoke(sessionId: string, revokedAt: Date): Promise<void>;
  /** "Sign out everywhere" (SEC-230). Already-revoked rows keep their original instant. */
  revokeAllForAdmin(adminUserId: string, revokedAt: Date): Promise<void>;
  /**
   * Phase 33g — the KILL SWITCH revokes EVERY admin session, across all admins (`SEC-242`). The
   * Console path (33f) has the acting owner and could scope it; the alert-LINK path is session-less
   * and has no actor, so the shared `lockStudioCore` uses this. On a single-owner shop the two are
   * the same set; when staff exist this is the one that still signs everyone out. Returns the count.
   */
  revokeAllAdminSessions(revokedAt: Date): Promise<number>;
};

/** The one projection of an ADMIN `Session` row. Named once so two reads cannot drift apart. */
const SESSION_COLUMNS = {
  sessionId: session.id,
  adminUserId: session.subjectId,
  expiresAt: session.expiresAt,
  lastSeenAt: session.lastSeenAt,
  revokedAt: session.revokedAt,
  factorsJson: session.factorsJson,
  ip: session.ip,
  userAgent: session.userAgent,
  city: session.city,
};

export function createAdminSessionStore(database: Executor): AdminSessionStore {
  return {
    async insert(row: AdminSessionInsert): Promise<string> {
      // `id` is omitted deliberately: the schema mints a UUID v7 through `$defaultFn(newId)`
      // (DM-03), so there is exactly one place ids come from — and `RETURNING` hands back the
      // id that was actually written rather than one the caller guessed.
      const rows = await database
        .insert(session)
        .values({
          // Canon entity 25: ADMIN sessions are separate rows with a separate cookie and a
          // shorter TTL. `subjectId` is polymorphic and carries no FK (phase 5b).
          subjectType: 'ADMIN',
          subjectId: row.adminUserId,
          tokenHash: row.tokenHash,
          mode: row.mode,
          factorsJson: row.factorsJson,
          ip: row.ip,
          userAgent: row.userAgent,
          expiresAt: row.expiresAt,
          lastSeenAt: row.lastSeenAt,
          // SEC-230's device list. `undefined` becomes NULL — an unknown city is honestly blank,
          // never a guess.
          city: row.city ?? null,
        })
        .returning({ id: session.id });

      const inserted = rows[0];
      if (inserted === undefined) {
        // An INSERT … RETURNING always yields a row. If it somehow did not, we must NOT hand
        // back a plausible-looking id: a session nobody can name is a session nobody can revoke.
        throw new Error('Session insert returned no row');
      }
      return inserted.id;
    },

    async findByTokenHash(tokenHash: string): Promise<AdminSessionRecord | null> {
      const rows = await database
        .select(SESSION_COLUMNS)
        .from(session)
        .where(
          and(
            eq(session.tokenHash, tokenHash),
            // A CUSTOMER row can never satisfy an ADMIN cookie, even in the impossible event of
            // a digest collision across subject types.
            eq(session.subjectType, 'ADMIN'),
            // DM-04: a soft-deleted row is not a row. Filtering here rather than in the console
            // keeps "deleted means invisible" a property of every read of this table.
            isNull(session.deletedAt),
          ),
        )
        .limit(1);

      return rows[0] ?? null;
    },

    async findById(sessionId: string): Promise<AdminSessionRecord | null> {
      const rows = await database
        .select(SESSION_COLUMNS)
        .from(session)
        .where(
          and(
            eq(session.id, sessionId),
            eq(session.subjectType, 'ADMIN'),
            isNull(session.deletedAt), // DM-04
          ),
        )
        .limit(1);

      return rows[0] ?? null;
    },

    async touch(sessionId: string, seenAt: Date): Promise<void> {
      await database.update(session).set({ lastSeenAt: seenAt }).where(eq(session.id, sessionId));
    },

    async update(sessionId: string, patch: AdminSessionPatch): Promise<void> {
      // Built explicitly rather than by spreading `patch`, so that a key the caller did not set
      // can never reach the UPDATE as `undefined` and be written as NULL. `exactOptionalPropertyTypes`
      // makes "absent" and "set to undefined" different things; so does this.
      const values: Record<string, unknown> = {};
      if (patch.tokenHash !== undefined) values.tokenHash = patch.tokenHash;
      if (patch.factorsJson !== undefined) values.factorsJson = patch.factorsJson;
      if (patch.lastSeenAt !== undefined) values.lastSeenAt = patch.lastSeenAt;
      if (patch.ip !== undefined) values.ip = patch.ip;
      if (patch.userAgent !== undefined) values.userAgent = patch.userAgent;
      if (patch.city !== undefined) values.city = patch.city;
      if (patch.revokedAt !== undefined) values.revokedAt = patch.revokedAt;

      if (Object.keys(values).length === 0) return;

      await database.update(session).set(values).where(eq(session.id, sessionId));
    },

    async listLive(adminUserId: string, now: Date): Promise<readonly AdminDeviceRecord[]> {
      return database
        .select({
          sessionId: session.id,
          createdAt: session.createdAt,
          lastSeenAt: session.lastSeenAt,
          expiresAt: session.expiresAt,
          ip: session.ip,
          userAgent: session.userAgent,
          city: session.city,
        })
        .from(session)
        .where(
          and(
            eq(session.subjectType, 'ADMIN'),
            eq(session.subjectId, adminUserId),
            isNull(session.revokedAt),
            isNull(session.deletedAt), // DM-04: a soft-deleted row is not a row.
            gt(session.expiresAt, now),
          ),
        )
        .orderBy(desc(session.lastSeenAt));
    },

    async revoke(sessionId: string, revokedAt: Date): Promise<void> {
      await database.update(session).set({ revokedAt }).where(eq(session.id, sessionId));
    },

    async revokeAllForAdmin(adminUserId: string, revokedAt: Date): Promise<void> {
      await database
        .update(session)
        .set({ revokedAt })
        .where(
          and(
            eq(session.subjectType, 'ADMIN'),
            eq(session.subjectId, adminUserId),
            // An already-revoked row keeps its ORIGINAL instant: the ledger records when a
            // session actually died, not when someone last pressed the button.
            isNull(session.revokedAt),
          ),
        );
    },

    async revokeAllAdminSessions(revokedAt: Date): Promise<number> {
      const revoked = await database
        .update(session)
        .set({ revokedAt })
        .where(
          and(
            eq(session.subjectType, 'ADMIN'),
            // Every admin, not just one — the kill switch signs the whole studio out (SEC-242).
            isNull(session.revokedAt),
            isNull(session.deletedAt), // DM-04: a soft-deleted row is not a row.
          ),
        )
        .returning({ id: session.id });
      return revoked.length;
    },
  };
}
