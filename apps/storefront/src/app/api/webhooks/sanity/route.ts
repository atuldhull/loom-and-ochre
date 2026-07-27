import { redis, RedisUnavailableError } from '@repo/adapter-upstash/client';
import { fixedWindowRateLimit } from '@repo/adapter-upstash/rate-limit';
import { db, dbUnpooled } from '@repo/db';
import { auditLog, webhookEvent } from '@repo/db/schema';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';

import { clientIpFrom, UNKNOWN_IP } from '../../../../actions/_request-context';
import { env } from '../../../../env';
import { revalidationTargetsFor, webhookBodySchema, type WebhookDocument } from './revalidation';
import { verifyWebhookSignature } from './signature';

/**
 * POST /api/webhooks/sanity — the Sanity content-revalidation webhook (phase 12C).
 *
 * THE FIRST WEBHOOK IN THE REPO, and therefore the reference pattern phase 23 (payments) will
 * copy — written boringly on purpose. The pattern is: read the raw body BEFORE parsing →
 * constant-time signature compare → rate-limit AFTER the signature → WebhookEvent idempotency
 * on `externalEventId` → do the work → flip `processedAt` and write ONE AuditLog row in the
 * SAME transaction. Fails closed: a bad signature is a 401, a genuine internal failure is a
 * 500 (which makes Sanity retry), and a replayed event is a no-op.
 *
 * DEVIATIONS FROM THE PRD, each forced by build order and flagged in the phase report:
 *  - PRD §20.5.4 says a webhook "returns 200 fast and does the work in an Inngest step".
 *    Inngest is not wired until phase 27, so the work runs INLINE. `revalidateTag` is
 *    milliseconds and a 5xx makes Sanity retry, so the durability guarantee still holds.
 *  - There is no `mutation()` wrapper (phase 32): the AuditLog row is a PLAIN insert inside
 *    the transaction. This route carries no session and grants no capability — actor SYSTEM.
 */
export const runtime = 'nodejs';

/** PRD §20.5.4: 60 requests per minute, keyed by IP, applied AFTER the signature verifies. */
const RATE_LIMIT = { limit: 60, windowMs: 60_000 } as const;

/** Postgres unique-violation SQLSTATE — a WebhookEvent we have seen before (idempotency). */
const UNIQUE_VIOLATION = '23505';

/** The one duplicate response, returned whenever an event has already been processed. */
function duplicate(): Response {
  return Response.json({ status: 'duplicate' }, { status: 200 });
}

export async function POST(req: Request): Promise<Response> {
  // --- Step 1: verify BEFORE parsing -------------------------------------------------------
  // The raw bytes, read with req.text() — never req.json() first, or a re-serialised body
  // would have a different byte sequence and every signature would fail.
  const rawBody = await req.text();

  const verdict = verifyWebhookSignature({
    rawBody,
    header: req.headers.get('sanity-webhook-signature'),
    secret: env.SANITY_WEBHOOK_SECRET,
    nowMs: Date.now(),
  });
  if (!verdict.ok) {
    // A security event, logged with a SECRET-FREE reason (§4 rule 3). 401, empty body, no row.
    console.warn(`[webhook:sanity] signature rejected (${verdict.reason})`);
    return new Response(null, { status: 401 });
  }

  // --- Step 2: rate-limit, AFTER the signature ---------------------------------------------
  // Keyed by IP so an attacker cannot exhaust the budget for real deliveries. Redis down →
  // the limiter fails open (canon §13.9): a dead cache degrades, it does not close the shop.
  const rate = await fixedWindowRateLimit(`webhook:sanity:${clientIp(req)}`, RATE_LIMIT);
  if (!rate.allowed) return new Response(null, { status: 429 });

  // --- Step 3: parse, validate, record -----------------------------------------------------
  let doc: WebhookDocument;
  try {
    doc = webhookBodySchema.parse(JSON.parse(rawBody));
  } catch {
    // A body missing _id, _rev or _type (or malformed JSON) → 400, no row.
    return new Response(null, { status: 400 });
  }

  const externalEventId = `${doc._id}:${doc._rev}`;

  let eventId: string;
  try {
    const inserted = await db
      .insert(webhookEvent)
      .values({
        source: 'SANITY',
        externalEventId,
        payloadJson: doc,
        attempts: 0,
        processedAt: null,
      })
      .returning({ id: webhookEvent.id });
    const insertedRow = inserted[0];
    // .returning() always yields the inserted row on success; the guard satisfies the type.
    if (insertedRow === undefined) return new Response(null, { status: 500 });
    eventId = insertedRow.id;
  } catch (error) {
    if (!isUniqueViolation(error)) {
      // The insert itself failed for a non-idempotency reason (e.g. the DB is unreachable).
      // There is no row to annotate — 500 so Sanity retries.
      console.error('[webhook:sanity] WebhookEvent insert failed', error);
      return new Response(null, { status: 500 });
    }
    // A row for this externalEventId already exists. If it was already processed, this is a
    // pure replay — return duplicate and revalidate NOTHING a second time. If it is still
    // unprocessed (a previously-failed delivery), it is re-processable: fall through.
    const existing = await db
      .select({ id: webhookEvent.id, processedAt: webhookEvent.processedAt })
      .from(webhookEvent)
      .where(eq(webhookEvent.externalEventId, externalEventId));
    const row = existing[0];
    if (row === undefined) {
      // Vanishingly unlikely (the row lost the race then vanished) — retry-safe as a 500.
      return new Response(null, { status: 500 });
    }
    if (row.processedAt !== null) return duplicate();
    eventId = row.id;
  }

  // --- Steps 4 & 5: revalidate, then flip processedAt + audit in ONE transaction -----------
  try {
    const outcome = await processEvent(eventId, doc);
    return outcome === 'duplicate' ? duplicate() : Response.json({ status: 'ok' }, { status: 200 });
  } catch (error) {
    // A genuine internal failure in the work. Record it, leave processedAt null, return 500
    // so Sanity retries — the retry re-processes and revalidates (§2, §5 AC 6).
    await recordFailure(eventId, error);
    return new Response(null, { status: 500 });
  }
}

/**
 * The work: revalidate the tags, delete the exact last-good keys, then — inside one
 * transaction — CONDITIONALLY flip `processedAt` and, only if this delivery won that flip,
 * write the single AuditLog row.
 *
 * The conditional flip (`WHERE processedAt IS NULL`) is the concurrency guard (§2 step 5, §5
 * AC 5a). Two deliveries of the same event can both pass step 3 while neither has committed;
 * the row lock serialises their UPDATEs, exactly one matches a row, and the loser writes NO
 * audit row. One event, one audit row — under concurrency, not merely under sequential replay.
 * This is the line that, in phase 23, stands between a retried callback and a double refund.
 */
async function processEvent(
  eventId: string,
  doc: WebhookDocument,
): Promise<'processed' | 'duplicate'> {
  const { tags, lastGoodKeys } = revalidationTargetsFor(doc);

  // Step 4: revalidate the Next cache tags (idempotent, milliseconds). The 'max' profile is
  // Next 16's required second argument — the single-arg form is deprecated and a type error.
  for (const tag of tags) revalidateTag(tag, 'max');

  // Step 4 (cont.): delete the exact last-good keys the reader wrote. Redis down MUST NOT 500
  // (canon §13.9) — a RedisUnavailableError degrades; any other error is a real fault (→ 500).
  for (const key of lastGoodKeys) {
    try {
      await redis.del(key);
    } catch (error) {
      if (error instanceof RedisUnavailableError) continue;
      throw error;
    }
  }

  // Step 5: the atomic flip + audit (canon §6 rule 8: same transaction; audit fails → all fails).
  return dbUnpooled.transaction(async (tx) => {
    const flipped = await tx
      .update(webhookEvent)
      .set({ processedAt: new Date() })
      .where(and(eq(webhookEvent.id, eventId), isNull(webhookEvent.processedAt)))
      .returning({ id: webhookEvent.id });

    if (flipped.length === 0) {
      // Another delivery won the race and already flipped processedAt. Write no AuditLog row,
      // revalidate nothing further, roll back (nothing to roll back), and report a duplicate.
      return 'duplicate';
    }

    // One AuditLog row, in the SAME transaction. entityId must be a uuid, and a Sanity document
    // id is not one, so the audited entity is the WebhookEvent row; the Sanity documentId, type
    // and revision travel in afterJson (§2 step 5). A plain insert — not the mutation() wrapper.
    await tx.insert(auditLog).values({
      actorType: 'SYSTEM',
      actorId: null,
      mode: 'SYSTEM',
      entityType: 'WebhookEvent',
      entityId: eventId,
      action: 'content.updated',
      afterJson: { documentId: doc._id, type: doc._type, revision: doc._rev },
    });

    return 'processed';
  });
}

/**
 * Record a failed delivery on the WebhookEvent row: set `lastError`, increment `attempts`,
 * leave `processedAt` null. Best-effort — if even this write fails, the 500 already stands and
 * Sanity will retry regardless.
 */
async function recordFailure(eventId: string, error: unknown): Promise<void> {
  try {
    await db
      .update(webhookEvent)
      .set({
        lastError: errorMessage(error).slice(0, 1000),
        attempts: sql`${webhookEvent.attempts} + 1`,
      })
      .where(eq(webhookEvent.id, eventId));
  } catch (recordError) {
    console.error('[webhook:sanity] failed to record delivery failure', recordError);
  }
}

/**
 * True for a Postgres unique-violation. Drizzle wraps the driver error in a `DrizzleQueryError`
 * and hangs the real pg error (with the SQLSTATE) off `.cause`, so we check both the error and
 * its cause — the SQLSTATE can be one level down.
 */
function isUniqueViolation(error: unknown): boolean {
  return hasUniqueCode(error) || hasUniqueCode((error as { cause?: unknown })?.cause);
}

function hasUniqueCode(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The caller IP for the rate-limit bucket — through the SAME deployment contract the enquiry
 * limiter uses (phase 14f AC 5). This route used to read `x-forwarded-for`'s first hop and then
 * `x-real-ip` directly, on the reasoning that the rate limit here is a shock absorber rather
 * than a security control (the HMAC signature is, and it is checked BEFORE this line). That
 * reasoning still holds — but two different rules for deciding which forwarding header to
 * believe is precisely the shape of the 14f defect, so there is now one rule and one place it
 * is written down.
 *
 * Where no trusted proxy vouched for an address, every caller shares one bucket. Harmless here:
 * the budget is 60/minute and only a correctly-signed Sanity delivery ever reaches it.
 */
function clientIp(req: Request): string {
  return clientIpFrom((name) => req.headers.get(name), env.TRUSTED_PROXY) ?? UNKNOWN_IP;
}
