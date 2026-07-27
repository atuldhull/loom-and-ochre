import { dedupeKey as computeDedupeKey } from '@repo/core/alerts';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';

import type { db } from '../client';
import type { AlertChannel, AlertType } from '../schema/enums';
import { alertEvent } from '../schema/ops';

/**
 * The `AlertEvent` statements the admin session runtime needs (phase 31b §2.1; canon §8.2 #36).
 *
 * **THIS FILE WRITES ROWS. IT SENDS NOTHING.** `sentAt` is `null` on every row it inserts and
 * there is no method here that could set it: delivery — Resend, Better Stack, the phone call —
 * is **phase 33**, and half an alert pipeline built early is a pipeline nobody trusts. A row
 * with `sentAt = null` is a queue entry, and the queue is the database.
 *
 * `channel` is `NOT NULL` (canon #36), so every write below picks one explicitly.
 *
 * NO DEFAULT INSTANCE, for the same reason as `./admin-session.ts`: `../client` binds itself to
 * `@repo/env`, and the console is a second deployable with its own env parse. The `import type`
 * above is erased at build time.
 */

/** A pooled drizzle client, or a test's transaction. `import type` — no runtime import. */
export type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>;

export type AlertEventInsert = {
  readonly type: AlertType;
  readonly channel: AlertChannel;
  /**
   * `payloadJson` is `NOT NULL`. It carries IDS AND NOTHING ELSE — never a session token, never
   * an email address, never a raw IP: phase 33 reads the `Session` row by id when it composes
   * the message, and an alert queue that holds a credential is a credential store.
   */
  readonly payloadJson: Readonly<Record<string, unknown>>;
  /**
   * Phase 33d — the entity the alert is ABOUT (`uuid`, or `null` for an alert about no single
   * entity, e.g. a login burst). Feeds the SEC-252 dedup key and 33e's compose-join. Absent is `null`.
   */
  readonly entityId?: string | null;
};

export type AlertEventRecord = {
  readonly id: string;
  readonly type: AlertType;
  readonly channel: AlertChannel;
  readonly payloadJson: unknown;
  readonly sentAt: Date | null;
  readonly createdAt: Date;
};

export type AlertEventStore = {
  insert(row: AlertEventInsert): Promise<void>;
  /** Newest first. Exists so a spec can assert "exactly one row, and it is unsent". */
  listByType(type: AlertType): Promise<readonly AlertEventRecord[]>;
  /** Phase 33d — the dispatch queue: undelivered rows (`sentAt IS NULL`), OLDEST first. */
  listPending(limit?: number): Promise<readonly AlertEventRecord[]>;
  /**
   * Phase 33d — stamp `sentAt`, IDEMPOTENTLY: the `WHERE "sentAt" IS NULL` guard means a second
   * dispatch of the same row writes nothing, so a row is marked sent exactly once even if two
   * dispatchers race it. Returns whether THIS call was the one that stamped it.
   */
  markSent(id: string, at: Date): Promise<boolean>;
};

export function createAlertEventStore(
  database: Executor,
  // The clock, injectable so a spec can pin two emissions to the same minute (the SEC-252 dedup)
  // without racing a real minute boundary. Production reads the wall clock.
  now: () => Date = () => new Date(),
): AlertEventStore {
  return {
    async insert(row: AlertEventInsert): Promise<void> {
      const entityId = row.entityId ?? null;
      // SEC-252: the app computes the dedup key and the DATABASE enforces it (partial unique index +
      // ON CONFLICT DO NOTHING) — a flood of the same alert in one minute collapses to ONE row per
      // channel, never a check-then-insert race. `DO NOTHING` writes nothing on a conflict, so the
      // FIRST row (and its sentAt=null) stands and the dispatcher delivers exactly it.
      const dedupeKey = computeDedupeKey({ type: row.type, entityId, channel: row.channel, at: now() });
      // `id` is omitted deliberately: the schema mints a UUID v7 through `$defaultFn(newId)`
      // (DM-03), so there is exactly one place ids come from.
      await database
        .insert(alertEvent)
        .values({
          type: row.type,
          channel: row.channel,
          payloadJson: row.payloadJson,
          entityId,
          dedupeKey,
          // Phase 33's dispatcher sets this when it actually sends. Writing anything else here
          // would be a record of a message nobody received.
          sentAt: null,
        })
        .onConflictDoNothing();
    },

    async listByType(type: AlertType): Promise<readonly AlertEventRecord[]> {
      return database
        .select({
          id: alertEvent.id,
          type: alertEvent.type,
          channel: alertEvent.channel,
          payloadJson: alertEvent.payloadJson,
          sentAt: alertEvent.sentAt,
          createdAt: alertEvent.createdAt,
        })
        .from(alertEvent)
        .where(eq(alertEvent.type, type))
        .orderBy(desc(alertEvent.createdAt));
    },

    async listPending(limit = 100): Promise<readonly AlertEventRecord[]> {
      return database
        .select({
          id: alertEvent.id,
          type: alertEvent.type,
          channel: alertEvent.channel,
          payloadJson: alertEvent.payloadJson,
          sentAt: alertEvent.sentAt,
          createdAt: alertEvent.createdAt,
        })
        .from(alertEvent)
        .where(isNull(alertEvent.sentAt))
        // Oldest first — the queue is FIFO, so a stuck old row is not starved by fresh ones.
        .orderBy(asc(alertEvent.createdAt))
        .limit(limit);
    },

    async markSent(id: string, at: Date): Promise<boolean> {
      // Idempotent: the `sentAt IS NULL` guard means only the FIRST dispatch stamps the row. A
      // `.returning()` of the id tells the caller whether it was the one that did it.
      const stamped = await database
        .update(alertEvent)
        .set({ sentAt: at })
        .where(and(eq(alertEvent.id, id), isNull(alertEvent.sentAt)))
        .returning({ id: alertEvent.id });
      return stamped.length > 0;
    },
  };
}
