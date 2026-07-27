import { sql } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { appendOnlyColumns, universalColumns } from './_columns';
import { alertChannel, alertType, consentPurpose, settingScope, webhookSource } from './enums';
import { adminUser } from './admin';

/**
 * The four ops/compliance tables (canon §8.2 #36–#39) and the five human-code sequences
 * (DM-03). TABLES ONLY — nothing writes AlertEvent (phase 33), nothing writes WebhookEvent
 * (phases 23/24), nothing writes ConsentRecord (phase 48), and the audit wrapper is phase 32.
 *
 * AuditLog (canon #35) is NOT here and is NOT a new table: phase 3 built it, canon-shaped
 * (`undoesAuditId`, no `isUndone`, no `undoneByAuditId`), in db/schema/audit-log.ts, which the
 * barrel already exports. Re-exporting it from this module too would put the same symbol in
 * two of index.ts's star exports, and ESM silently DROPS a name that two `export *`s both
 * provide — drizzle-kit would stop seeing the table. So: one home, audit-log.ts.
 */

/**
 * Setting (canon #38) — a tunable an owner might change is a Setting row, never an env var
 * (NN-07). `valueJson` is jsonb and the JSON type is load-bearing: numbers are JSON numbers,
 * maintenanceMode is a JSON boolean, humanCodePrefix is a JSON string ("LO" — a placeholder,
 * D3), and the [BLOCKED: OQ-04]/[BLOCKED: OQ-13] rows are JSON null. Launch defaults are
 * seeded by migration 0009; a Setting change is audit-logged like any other mutation.
 */
export const setting = pgTable(
  'Setting',
  {
    ...universalColumns,
    key: text('key').notNull(), // plain text — never citext (phase 5a §2.3)
    valueJson: jsonb('valueJson').notNull(), // jsonb 'null' is a VALUE; the column itself is NOT NULL
    scope: settingScope('scope').notNull(), // GLOBAL | MARKET
    updatedBy: uuid('updatedBy'), // null until an AdminUser exists; the Console sets it
  },
  (table) => [
    unique('uq_setting_key_scope').on(table.key, table.scope),
    foreignKey({
      name: 'fk_setting_updated_by',
      columns: [table.updatedBy],
      foreignColumns: [adminUser.id],
    }),
    index('idx_setting_updated_by').on(table.updatedBy),
  ],
);

/**
 * WebhookEvent (canon #37) — THE inbound-idempotency table: a replayed webhook is a no-op,
 * not a double refund (PRD §20.4.8). Append-only: no updatedAt, no soft-delete trio, no
 * version, no set_updated_at trigger (PRD §20.4.3 names it an exception alongside AuditLog).
 * Outbound idempotency is a different mechanism — Payment/Refund idempotencyKey, DM-11, 5c.
 */
export const webhookEvent = pgTable(
  'WebhookEvent',
  {
    ...appendOnlyColumns,
    source: webhookSource('source').notNull(), // RAZORPAY | STRIPE | SHIPROCKET | SANITY
    externalEventId: text('externalEventId').notNull(), // the gateway's own event id — plain text
    payloadJson: jsonb('payloadJson').notNull(), // scrubbed: no PAN, no CVV — asserted at the handler (phase 23/24)
    receivedAt: timestamp('receivedAt', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processedAt', { withTimezone: true }),
    attempts: integer('attempts').notNull(),
    lastError: text('lastError'),
  },
  (table) => [
    // PRD §20.4.8: the constraint that stops a double refund from a replayed webhook.
    unique('uq_webhook_event_external_event_id').on(table.externalEventId),
  ],
);

/**
 * AlertEvent (canon #36) — D5: the owner is told, out-of-band, when the dangerous things
 * happen. `channel` is EMAIL (Resend) | PHONE_CALL (Better Stack escalation, highest-severity
 * only) — SMS and PUSH are dead, they had no vendor (§7.18.1, RISK-01). Nothing sends in 5a;
 * the sender is phase 33.
 */
export const alertEvent = pgTable(
  'AlertEvent',
  {
    ...universalColumns,
    type: alertType('type').notNull(), // eight values as of 0008 (canon #36)
    payloadJson: jsonb('payloadJson').notNull(),
    channel: alertChannel('channel').notNull(),
    sentAt: timestamp('sentAt', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledgedAt', { withTimezone: true }),
    // Phase 33d (migration 0025). `entityId` is the row the alert is ABOUT — the SEC-252 dedup key
    // and 33e's compose-join; nullable (a login burst is about no single entity). `dedupeKey` is
    // the app-computed `alert:<type>:<entityId|none>:<channel>:<minute>` that collapses a flood to
    // one row via the partial unique index + ON CONFLICT DO NOTHING (like "AuditLog"."dedupeKey").
    entityId: uuid('entityId'),
    dedupeKey: text('dedupeKey'),
    // Phase 33g (migration 0026). The single-use burn of THIS alert's lock-link token (SEC-241),
    // in the SAME transaction as the lock — Postgres, never Redis: a cache outage must never be able
    // to stop her locking the studio (the emergency brake fails OPEN, unlike 33b's fail-closed nonce).
    lockTokenUsedAt: timestamp('lockTokenUsedAt', { withTimezone: true }),
  },
  (table) => [
    index('idx_alert_event_type_created_at').on(table.type, table.createdAt),
    uniqueIndex('uq_alertevent_dedupekey')
      .on(table.dedupeKey)
      .where(sql`"dedupeKey" IS NOT NULL`),
  ],
);

/**
 * ConsentRecord (canon #39) — DPDP/GDPR proof-of-consent: what was consented to, and when,
 * and nothing more. No consent LOGIC in 5a — the banner and the gate are phase 48.
 * `subjectKey` is a customerId or an anonymous id, so it is text, not a uuid FK.
 */
export const consentRecord = pgTable(
  'ConsentRecord',
  {
    ...universalColumns,
    subjectKey: text('subjectKey').notNull(),
    purpose: consentPurpose('purpose').notNull(),
    granted: boolean('granted').notNull(), // never pre-ticked (NN-01) — but that is the UI's rule, not a default here
    source: text('source').notNull(), // e.g. 'cookie-banner', 'account-settings'
    gpcSignalSeen: boolean('gpcSignalSeen').notNull(),
    policyVersion: text('policyVersion').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(), // when consent was expressed; createdAt is the row write
  },
  (table) => [index('idx_consent_record_subject_key_purpose').on(table.subjectKey, table.purpose)],
);

/**
 * The five human-code sequences (DM-03: a customer never sees a UUID). `nextHumanCode()` in
 * db/human-codes.ts is the ONLY sanctioned producer of a value from these; the prefix comes
 * from the `humanCodePrefix` Setting row, never a literal (D3). A rolled-back transaction
 * burns a number — that is the accepted cost of the sequence mechanism DM-03 mandates; a
 * counter table would be a row lock on every checkout.
 *
 * Target columns, all `text NOT NULL UNIQUE`, no DB DEFAULT: Piece.pieceCode and
 * Edition.editionCode exist (phase 4 — edition_code_seq closes the generator gap phase 4
 * left); Order.orderNumber, CommissionRequest.commissionRef and COA.coaNumber arrive in
 * 5c/5d.
 */
export const orderNumberSeq = pgSequence('order_number_seq', { startWith: 10001 }); // LO-10042 — unpadded
export const pieceCodeSeq = pgSequence('piece_code_seq', { startWith: 1 }); // LO-P-0007
export const commissionRefSeq = pgSequence('commission_ref_seq', { startWith: 1 }); // LO-C-0031
export const coaNumberSeq = pgSequence('coa_number_seq', { startWith: 1 }); // LO-COA-0007
export const editionCodeSeq = pgSequence('edition_code_seq', { startWith: 1 }); // LO-E-0004
