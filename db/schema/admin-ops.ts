import { integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

/**
 * AdminSignInAttempt (phase 30b §2.2) — the POSTGRES tier of the admin sign-in rate limiter.
 *
 * **NOT a canon §8.2 entity, and deliberately not one.** It is an operational counter: it holds
 * one row per (bucket, fixed window), it carries no business meaning, and it is PRUNABLE — a
 * later ops phase may delete expired windows freely. `AuditLog` is the opposite of this table in
 * every respect (append-only, never pruned, one row per mutation); nothing here is a substitute
 * for an audit row, and phase 30e writes its `admin.signInRejected` rows to `AuditLog` as well.
 *
 * WHY A SECOND COUNTER TABLE, next to 14e's `RateLimitCounter`: they have the same shape and
 * opposite blast radii. `RateLimitCounter` is the STOREFRONT's public-form counter, written by
 * anonymous visitors on the public origin at storefront volume. This one is the ADMIN origin's,
 * and the thing it protects is the door to the whole business (`SEC-235`…`SEC-238`). Keeping
 * them apart means a flood of contact-form spam can never interact with — or be pruned
 * alongside — the record of who has been knocking on the console. Phase 30b §2.2 names this
 * table, these columns and this unique constraint explicitly.
 *
 * `bucketKey` holds `admin:signin:<bucket>:<ip or Google sub>`. A `sub` is not a secret and not
 * an email; no personal data lands here.
 *
 * No `universalColumns`: nothing to soft-delete (DM-04 protects business records, and a counter
 * is not one), nothing to version, no `deletedBy` actor, no `updatedAt` trigger — `count` moves
 * and nothing else does.
 */
export const adminSignInAttempt = pgTable(
  'AdminSignInAttempt',
  {
    // uuidv7, minted by the caller (`newId()`), exactly like every other id in this schema —
    // the upsert supplies it because a row that never conflicts still needs one.
    id: uuid('id').primaryKey(),
    bucketKey: text('bucketKey').notNull(),
    /** The fixed window's start instant. With `bucketKey` it identifies exactly one counter. */
    windowStartedAt: timestamp('windowStartedAt', { withTimezone: true }).notNull(),
    count: integer('count').notNull(),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The ON CONFLICT target. Without it the upsert is a read-then-write and the limit is a
    // suggestion — two concurrent attempts must serialise on one row.
    unique('uq_admin_sign_in_attempt_bucket_key_window_started_at').on(
      table.bucketKey,
      table.windowStartedAt,
    ),
  ],
);
