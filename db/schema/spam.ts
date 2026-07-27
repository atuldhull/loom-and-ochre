import { index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * RateLimitCounter (phase 14e §2C) — the FALLBACK tier of the fail-closed enquiry limiter.
 *
 * NOT a canon §8.2 entity, and deliberately not one: it is infrastructure, not domain. It holds
 * no personal data — `bucketKey` is either `spam:enquiry.create:ip:<ip>` or
 * `spam:enquiry.create:email:<sha256 of the lowercased address>`, never an address in plaintext
 * (constraint 5).
 *
 * WHY IT EXISTS: §19.11.1 — "rate limiting fails closed for writes (if Redis is unreachable, we
 * fall back to a Postgres counter; if both are down, writes on the guarded endpoints are
 * refused, not waved through)". Redis is the fast path; Postgres is, as always, the system of
 * record (_context.md §3).
 *
 * Not a `universalColumns` table on purpose: there is nothing to soft-delete (DM-04 protects
 * business records, and a counter is not one), nothing to version, and no `deletedBy` actor.
 * The composite primary key IS the identity, and the upsert is one statement.
 *
 * [ASSUMPTION, flagged] Nothing prunes expired windows in this phase. The volume is one row per
 * IP per hour and one per email per day, `bua_app` has no DELETE grant by design, and inventing
 * a cleanup job here would be inventing phase-33 ops work. `idx_rate_limit_counter_window_start`
 * exists so that sweep is a one-line query when its phase arrives.
 */
export const rateLimitCounter = pgTable(
  'RateLimitCounter',
  {
    /** `spam:<action>:<scope>:<identity>` — built by core/spam/rate-limit.ts, never by SQL. */
    bucketKey: text('bucketKey').notNull(),
    /** The fixed window's start instant. Together with bucketKey it identifies one counter. */
    windowStart: timestamp('windowStart', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'pk_rate_limit_counter', columns: [table.bucketKey, table.windowStart] }),
    index('idx_rate_limit_counter_window_start').on(table.windowStart),
  ],
);
