import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';

import type { Tx } from '../human-codes';
import { enquiryMessage } from '../schema/engagement';

/**
 * db/repositories/enquiry-repo — the ONE insert behind `enquiry.create` (phase 14f §2), and the
 * `?ref` slug lookup that attaches a piece to it (FLOW-12.4).
 *
 * Repositories return DOMAIN OBJECTS, never ORM rows (canon §8). Both functions take the
 * MUTATION'S OWN transaction (`ctx.tx`), never a pool: the `EnquiryMessage` row and its
 * `AuditLog` row are written in one transaction or neither is (canon §6.8), and a repository
 * that opened its own connection would quietly break that.
 *
 * WHAT THIS FILE DOES NOT DO, and must never learn to:
 *   - it does not resolve `orderRefText`. FLOW-12 A1 is a SECURITY rule, not a UX one: telling a
 *     sender "that email doesn't match that order" is an enumeration oracle against `LO-xxxxx`.
 *     The text is stored verbatim and phase 38 shows it to Aarti as an unverified reference.
 *   - it does not touch `bodyText`. §19.6.2 stores and renders enquiry bodies as PLAIN TEXT with
 *     nothing auto-linked, so enquiry spam has no SEO value; the safest transformation of a
 *     stranger's words is none at all.
 *   - it does not read a `productId` from anyone. The id comes from `findProductIdBySlug` below,
 *     resolved SERVER-SIDE from `?ref`; a `productId` in the payload is ignored by the caller.
 */

/** What the action hands over. Everything the visitor typed has already been Zod-parsed. */
export type NewEnquiryMessage = {
  /** Verbatim, as they typed it. Never linkified, never trimmed of its own line breaks. */
  readonly bodyText: string;
  /** The server clock (`ctx.now`), never a client-supplied time. */
  readonly sentAt: Date;
  /** The only required identity on the form (the 14e migration; canon §8.2 #30's gap). */
  readonly senderEmail: string;
  readonly senderName: string | null;
  /** One of the seven §5.1.24 labels, as typed text — never a new enum. */
  readonly topic: string | null;
  /** Resolved server-side from `?ref`. Null when there was no ref, or the slug matched nothing. */
  readonly productId: string | null;
  /** Stored, never verified at submit time (FLOW-12 A1). */
  readonly orderRefText: string | null;
};

/** The domain object the action audits and the confirmation is rendered from. Never an ORM row. */
export type EnquiryMessageRecord = {
  readonly id: string;
  readonly threadId: string;
  readonly threadType: 'SUPPORT';
  readonly direction: 'INBOUND';
  readonly authorType: 'CUSTOMER';
  readonly sentAt: Date;
};

/**
 * Write the one `EnquiryMessage`, inside the caller's transaction.
 *
 * `threadId` for a FIRST inbound `SUPPORT` message is a new uuid v7 that the message's own
 * thread reuses — the rule phase 14e §2B chose, because canon #30 gives no other and a thread
 * has no table of its own at v1. Phase 38's reply writes an OUTBOUND row carrying this same
 * `threadId`.
 */
export async function insertEnquiryMessage(
  tx: Tx,
  values: NewEnquiryMessage,
): Promise<EnquiryMessageRecord> {
  const id = newId();
  const threadId = newId();

  await tx.insert(enquiryMessage).values({
    id,
    threadType: 'SUPPORT',
    threadId,
    direction: 'INBOUND',
    authorType: 'CUSTOMER',
    bodyText: values.bodyText,
    sentAt: values.sentAt,
    senderEmail: values.senderEmail,
    senderName: values.senderName,
    topic: values.topic,
    productId: values.productId,
    orderRefText: values.orderRefText,
  });

  return {
    id,
    threadId,
    threadType: 'SUPPORT',
    direction: 'INBOUND',
    authorType: 'CUSTOMER',
    sentAt: values.sentAt,
  };
}

/** What `?ref` resolves to. `null` from `findProductBySlug` means "attach nothing" — never an error. */
export type EnquiryProductRef = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
};

/**
 * FLOW-12.4 — `?ref={product-slug}` → the Product, resolved SERVER-SIDE by slug.
 *
 * An UNKNOWN slug returns `null`, and that is not an error: a stale link, a typo or a probe
 * attaches nothing and the message still sends (AC 4). A soft-deleted or unpublished Product is
 * likewise nothing — `deletedAt IS NULL` and the published filter are the same read filter the
 * storefront uses everywhere else, so `?ref` can never surface a piece the site does not show.
 *
 * The client's own `productId` is never consulted; this function is the only way an id is
 * obtained, which is what makes "a forged `productId` in the payload is ignored" structurally
 * true rather than a check someone could forget.
 */
export async function findProductBySlug(tx: Tx, slug: string): Promise<EnquiryProductRef | null> {
  const result = await tx.execute(sql`
    SELECT p."id" AS "id", p."slug" AS "slug", p."title" AS "title"
    FROM "Product" p
    WHERE p."slug" = ${slug}
      AND p."deletedAt" IS NULL
      AND p."status" = 'PUBLISHED'
    LIMIT 1
  `);
  const rows = result.rows as EnquiryProductRef[];
  return rows[0] ?? null;
}
