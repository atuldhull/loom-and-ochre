import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import {
  createFormTokenService,
  createRateLimiter,
  ENQUIRY_EMAIL_WINDOW,
  ENQUIRY_IP_WINDOW,
  ENQUIRY_SHARED_IP_WINDOW,
  UNKNOWN_IP,
  type CounterStore,
  type EmailMessage,
  type EmailPort,
  type EmailSendResult,
  type RateLimitBreachAudit,
} from '@repo/core';
import type { TrustedProxy } from '@repo/env';
import { dbUnpooled, pools } from '@repo/db';
import type { Tx } from '@repo/db/human-codes';
import { createRateLimitCounterStore } from '@repo/db/repositories/rate-limit-counter';
import type { ContactSettings } from '@repo/db/repositories/settings';
import { auditLog } from '@repo/db/schema';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createMutation,
  type AuditRow,
  type MutationDeps,
} from '../../apps/storefront/src/actions/_mutation';
import {
  CONTACT_FORM_ID,
  createEnquiryAction,
  type EnquiryDeps,
} from '../../apps/storefront/src/actions/enquiry-create';
import { clientIpFrom } from '../../apps/storefront/src/actions/_request-context';
import type { EnquiryOutcome } from '../../apps/storefront/src/lib/enquiry/form-state';

/**
 * Phase 14f §6 — `enquiry.create` against a REAL Postgres.
 *
 * This is the security-shaped surface of phase 14: the rate limiter, the honeypot, the silent
 * drop, the fail-closed refusal and the audit-in-the-same-transaction guarantee. None of it can
 * be proven against a mocked database (canon §8), so every write runs inside a SAVEPOINT within
 * an outer, rolled-back transaction — the same harness `_mutation.test.ts` established. The
 * assertions see committed-to-the-savepoint state and the database is left exactly as it was,
 * including `AuditLog`, which is append-only and could not be cleaned up if it really committed.
 *
 * The clock is FIXED and injected. A form token carries a signed render timestamp, and a test
 * that used the wall clock would be a test that flakes on a slow machine at the 1.5 s boundary.
 */

class Rollback extends Error {}

async function inRollbackTx(fn: (tx: Tx) => Promise<void>): Promise<void> {
  try {
    await dbUnpooled.transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

/** A seeded, published Product — the `?ref` slug resolves to this one (§5 AC 4). */
const REAL_PRODUCT_SLUG = 'a-kalamkari-panel-to-order';

const PEPPER = 'test-pepper-that-is-long-enough-abc';
const formTokens = createFormTokenService(nodeCryptoHash, PEPPER);

/** Render at T; submit at T + 2 s, comfortably past the 1.5 s floor and far inside 24 h. */
const RENDER_AT = new Date('2026-07-20T09:00:00.000Z');
const SUBMIT_AT = new Date(RENDER_AT.getTime() + 2000);

const CLIENT_IP = '203.0.113.9';

/** The production `writeAudit`, lifted so a test can wrap or break it. */
async function writeAudit(tx: Tx, row: AuditRow): Promise<void> {
  await tx.insert(auditLog).values({
    at: row.at,
    actorType: row.actorType,
    actorId: null,
    mode: row.mode,
    entityType: row.entityType,
    entityId: row.entityId,
    action: row.action,
    beforeJson: row.beforeJson ?? null,
    afterJson: row.afterJson ?? null,
    reason: row.reason,
    ip: row.ip,
    userAgent: row.userAgent,
  });
}

function mutationDeps(tx: Tx, overrides: Partial<MutationDeps> = {}): MutationDeps {
  return {
    database: tx,
    readContext: () => Promise.resolve({ ip: CLIENT_IP, userAgent: 'test-agent/1.0' }),
    now: () => SUBMIT_AT,
    writeAudit,
    ...overrides,
  };
}

/** An in-memory `CounterStore` — the fast tier, standing in for Upstash. */
function memoryCounter(name: string): CounterStore & { reset: () => void } {
  const counts = new Map<string, number>();
  return {
    name,
    increment(bucketKey: string, windowStartMs: number): Promise<number> {
      const key = `${bucketKey}:${String(windowStartMs)}`;
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return Promise.resolve(next);
    },
    reset: () => {
      counts.clear();
    },
  };
}

/** A tier that is DOWN. It throws, which is exactly how the limiter learns to fall through. */
const deadCounter = (name: string): CounterStore => ({
  name,
  increment: () => Promise.reject(new Error(`${name} unreachable`)),
});

/** A collecting email port. `fail: true` makes every send THROW, as a dead transport would. */
function fakeEmailPort(options: { fail?: boolean } = {}): EmailPort & {
  readonly sent: EmailMessage[];
} {
  const sent: EmailMessage[] = [];
  return {
    name: 'fake',
    sent,
    send(message: EmailMessage): Promise<EmailSendResult> {
      sent.push(message);
      if (options.fail === true) return Promise.reject(new Error('transport exploded'));
      return Promise.resolve({ ok: true, providerMessageId: 'fake-1' });
    },
  };
}

const CONTACT_SETTINGS: ContactSettings = {
  enquirySlaLine: 'I reply within one working day, from the studio.',
  studioHoursLine: 'Monday to Saturday, 10:00 to 18:00 IST.',
  studioEmail: 'studio@example.test',
  whatsappNumber: '919876543210',
  instagramHandle: 'loomandochre',
  studioPostalAddress: null,
  studioLanguages: ['en'],
};

type Harness = {
  readonly run: (fields: Record<string, string>, token?: string) => Promise<EnquiryOutcome>;
  /**
   * THE REAL REQUEST HEADERS the action's IP is resolved from. Mutable, so a test can rotate a
   * forged value between runs the way an attacker rotates one between requests.
   */
  readonly requestHeaders: Headers;
  readonly emails: EmailMessage[];
  readonly breaches: RateLimitBreachAudit[];
  readonly degradations: string[];
  readonly sharedBucketReports: string[];
  readonly ackFailures: string[];
  readonly notificationFailures: string[];
};

/**
 * One configured `enquiry.create`, bound to the test's transaction. Everything injectable is
 * injected: the clock, the counters, the transport, the request context and the audit writer.
 *
 * **`readContext` RUNS THE REAL `clientIpFrom` OVER A REAL `Headers` OBJECT** (14f AC 5). It
 * used to resolve a hard-coded `ip`, which meant the forged-header test stubbed the very value
 * it claimed to prove and never executed the function under test at all. Now `options.ip` sets
 * the value of the header the mode TRUSTS, and everything else in `options.headers` is exactly
 * as untrustworthy here as it is in production.
 */
function harness(
  tx: Tx,
  options: {
    primary?: CounterStore;
    fallback?: CounterStore;
    emailPort?: EmailPort & { readonly sent: EmailMessage[] };
    settings?: ContactSettings;
    ip?: string;
    /** The deployment contract under test. Defaults to Vercel — the locked host (canon §3). */
    proxyMode?: TrustedProxy;
    /** Extra headers, forged or otherwise, exactly as they would arrive off the wire. */
    headers?: Record<string, string>;
    breakAudit?: boolean;
    settingsThrow?: boolean;
  } = {},
): Harness {
  const breaches: RateLimitBreachAudit[] = [];
  const degradations: string[] = [];
  const sharedBucketReports: string[] = [];
  const ackFailures: string[] = [];
  const notificationFailures: string[] = [];
  const emailPort = options.emailPort ?? fakeEmailPort();

  const proxyMode: TrustedProxy = options.proxyMode ?? 'vercel';
  const requestHeaders = new Headers(options.headers ?? {});
  // In `vercel`/`x-forwarded-for` mode the caller's `ip` is what the TRUSTED header carries; in
  // `none` mode there is no trusted header to put it in, and that is the point of that mode.
  const trustedHeader = proxyMode === 'vercel' ? 'x-vercel-forwarded-for' : proxyMode;
  if (proxyMode !== 'none' && !requestHeaders.has(trustedHeader)) {
    requestHeaders.set(trustedHeader, options.ip ?? CLIENT_IP);
  }

  const rateLimiter = createRateLimiter({
    hash: nodeCryptoHash,
    primary: options.primary ?? memoryCounter('upstash'),
    fallback: options.fallback ?? memoryCounter('postgres'),
    reportBreach: (record) => breaches.push(record),
    reportDegraded: (detail) => degradations.push(detail),
    reportSharedBucket: (detail) => sharedBucketReports.push(detail),
  });

  const deps: EnquiryDeps = {
    mutation: createMutation(
      mutationDeps(
        tx,
        options.breakAudit === true
          ? { writeAudit: () => Promise.reject(new Error('AuditLog insert refused')) }
          : {},
      ),
    ),
    rateLimiter,
    formTokens,
    emailPort,
    // The REAL resolver, over the REAL headers, under the declared mode. Nothing is stubbed.
    readContext: () =>
      Promise.resolve({
        ip: clientIpFrom((name) => requestHeaders.get(name), proxyMode) ?? UNKNOWN_IP,
        userAgent: 'test-agent/1.0',
      }),
    readContactSettings: () =>
      options.settingsThrow === true
        ? Promise.reject(new Error('Setting read failed'))
        : Promise.resolve(options.settings ?? CONTACT_SETTINGS),
    now: () => SUBMIT_AT,
    reportAckFailure: (reason) => ackFailures.push(reason),
    reportNotificationFailure: (reason) => notificationFailures.push(reason),
  };

  const action = createEnquiryAction(deps);
  const validToken = formTokens.issueFormToken(CONTACT_FORM_ID, RENDER_AT).token;

  return {
    requestHeaders,
    emails: emailPort.sent,
    breaches,
    degradations,
    sharedBucketReports,
    ackFailures,
    notificationFailures,
    run: (fields, token = validToken) => action({ fields, formToken: token }),
  };
}

/** A legitimate submission. Every test starts from this and changes one thing. */
function goodFields(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    email: 'meera@example.com',
    name: 'Meera',
    topic: 'Something else',
    message: 'Is the indigo closer to ink or to slate in daylight?',
    ...overrides,
  };
}

type EnquiryRow = {
  id: string;
  senderEmail: string | null;
  senderName: string | null;
  topic: string | null;
  productId: string | null;
  orderRefText: string | null;
  bodyText: string;
  threadType: string;
  direction: string;
  authorType: string;
};

async function enquiryRows(tx: Tx): Promise<EnquiryRow[]> {
  const result = await tx.execute(sql`
    SELECT "id", "senderEmail", "senderName", "topic", "productId", "orderRefText",
           "bodyText", "threadType", "direction", "authorType"
    FROM "EnquiryMessage"
    ORDER BY "createdAt"
  `);
  return result.rows as EnquiryRow[];
}

async function enquiryCount(tx: Tx): Promise<number> {
  const result = await tx.execute(sql`SELECT count(*)::int AS n FROM "EnquiryMessage"`);
  return Number((result.rows as { n: number }[])[0]?.n ?? 0);
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('enquiry.create — the happy path (§5 AC 3)', () => {
  it('writes EXACTLY ONE EnquiryMessage with the canon fields and a non-null senderEmail', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx);

      const outcome = await kit.run(goodFields());
      expect(outcome.status).toBe('SENT');

      expect(await enquiryCount(tx)).toBe(before + 1);
      const rows = await enquiryRows(tx);
      const row = rows[rows.length - 1];
      expect(row?.threadType).toBe('SUPPORT');
      expect(row?.direction).toBe('INBOUND');
      expect(row?.authorType).toBe('CUSTOMER');
      // The 14e migration's whole reason for existing: a guest has no Customer row, so without
      // this column there would be nobody to reply to.
      expect(row?.senderEmail).toBe('meera@example.com');
      expect(row?.senderName).toBe('Meera');
      expect(row?.topic).toBe('Something else');
    });
  });

  it('writes ONE AuditLog row in the SAME transaction, carrying no body and no address', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      await kit.run(goodFields());

      const rows = await enquiryRows(tx);
      const id = rows[rows.length - 1]?.id ?? '';
      const audits = await tx.select().from(auditLog).where(eq(auditLog.entityId, id));
      expect(audits).toHaveLength(1);
      expect(audits[0]?.entityType).toBe('EnquiryMessage');
      expect(audits[0]?.action).toBe('enquiry.create');
      expect(audits[0]?.actorType).toBe('CUSTOMER');
      expect(audits[0]?.mode).toBe('STOREFRONT');
      expect(audits[0]?.ip).toBe(CLIENT_IP);

      // Constraint 5: the append-only ledger records the ROUTING, never the words or the
      // address. A row that can never be edited or deleted must not hold more PII than canon
      // requires — the EnquiryMessage row itself holds both.
      const serialised = JSON.stringify(audits[0]?.afterJson);
      expect(serialised).not.toContain('meera@example.com');
      expect(serialised).not.toContain('indigo');
      expect(serialised).toContain('"topic":"Something else"');
      expect(serialised).toContain('"bodyLength"');
    });
  });

  it('given the audit write fails, then the enquiry is GONE (canon §6.8, §5 AC 3)', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx, { breakAudit: true });

      await expect(kit.run(goodFields())).rejects.toThrow('AuditLog insert refused');

      // The handler DID insert. The transaction rolled back, so the row is not there.
      expect(await enquiryCount(tx)).toBe(before);
    });
  });

  it('stores bodyText as PLAIN TEXT with no auto-linked URL (§19.6.2)', async () => {
    await inRollbackTx(async (tx) => {
      const body = 'Have a look at https://spam.example.com/cheap and www.spam.example.com too.';
      const kit = harness(tx);
      await kit.run(goodFields({ message: body }));

      const rows = await enquiryRows(tx);
      const stored = rows[rows.length - 1]?.bodyText ?? '';
      // Byte-for-byte what they typed. No <a>, no markdown, no href — enquiry spam gets no SEO.
      expect(stored).toBe(body);
      expect(stored).not.toContain('<a');
      expect(stored).not.toContain('href');
    });
  });

  it('sends exactly ONE acknowledgement and ONE studio notification, both after the commit', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      await kit.run(goodFields());

      expect(kit.emails).toHaveLength(2);
      // `AC-CONT-02`: exactly one ack per submission, to the sender.
      const ack = kit.emails.filter((message) => message.to === 'meera@example.com');
      expect(ack).toHaveLength(1);
      expect(ack[0]?.text).toContain('I reply within one working day, from the studio.');
      expect(ack[0]?.text).toContain('Is the indigo closer to ink');
      // RELEASE-PLAN D2: the studio notification, with Reply-To pointing at the customer.
      const notification = kit.emails.filter((message) => message.to === 'studio@example.test');
      expect(notification).toHaveLength(1);
      expect(notification[0]?.replyTo).toBe('meera@example.com');
    });
  });
});

describe('the ?ref product slug (FLOW-12.4, §5 AC 4)', () => {
  it('resolves a real slug to the productId SERVER-SIDE, with nothing typed by the customer', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      await kit.run(goodFields({ ref: REAL_PRODUCT_SLUG }));

      const rows = await enquiryRows(tx);
      const row = rows[rows.length - 1];
      expect(row?.productId).not.toBeNull();

      // It is the id of THAT product, resolved by slug — never a value from the payload.
      const expected = await tx.execute(
        sql`SELECT "id" FROM "Product" WHERE "slug" = ${REAL_PRODUCT_SLUG}`,
      );
      expect(row?.productId).toBe((expected.rows as { id: string }[])[0]?.id);
    });
  });

  it('IGNORES a client-supplied productId entirely — the schema strips it', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      // The forged id of a real, different Product. It must have no effect whatsoever.
      const forged = await tx.execute(
        sql`SELECT "id" FROM "Product" WHERE "status" = 'PUBLISHED' AND "deletedAt" IS NULL LIMIT 1`,
      );
      const forgedId = (forged.rows as { id: string }[])[0]?.id ?? '';

      await kit.run(goodFields({ productId: forgedId }));

      const rows = await enquiryRows(tx);
      // No `?ref` was given, so NOTHING is attached — the payload's id reached nothing.
      expect(rows[rows.length - 1]?.productId).toBeNull();
    });
  });

  it('an UNKNOWN slug attaches nothing and is NOT an error', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      const outcome = await kit.run(goodFields({ ref: 'nonsense-not-a-real-piece' }));

      expect(outcome.status).toBe('SENT');
      const rows = await enquiryRows(tx);
      expect(rows[rows.length - 1]?.productId).toBeNull();
    });
  });
});

describe('the order reference is NEVER verified at submit time (FLOW-12 A1, §5 AC 9)', () => {
  it('stores whatever they typed in orderRefText and never confirms or denies it', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      const outcome = await kit.run(
        goodFields({ topic: 'An order', orderNumber: 'LO-99999', email: 'stranger@example.com' }),
      );

      // No oracle: the same success, whatever the reference was. "That email doesn't match that
      // order" would be an enumeration attack against LO-xxxxx, one guess at a time.
      expect(outcome.status).toBe('SENT');
      const rows = await enquiryRows(tx);
      expect(rows[rows.length - 1]?.orderRefText).toBe('LO-99999');
    });
  });
});

describe('the silent drop (§19.11.2, §5 AC 2)', () => {
  it('a FILLED HONEYPOT returns the success shape and writes ZERO rows', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx);
      // The rotating field name is derived from the TOKEN's issue time, not from `now`.
      const honeypotName = formTokens.honeypotFieldName(CONTACT_FORM_ID, RENDER_AT);

      const outcome = await kit.run(goodFields({ [honeypotName]: 'http://spam.example' }));

      expect(outcome.status).toBe('SENT');
      expect(await enquiryCount(tx)).toBe(before);
      expect(kit.emails).toHaveLength(0);
    });
  });

  it('a submission UNDER 1.5 s returns the success shape and writes ZERO rows', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx);
      // Rendered 300 ms ago. No human filled a seven-field form in 300 ms.
      const fresh = formTokens.issueFormToken(
        CONTACT_FORM_ID,
        new Date(SUBMIT_AT.getTime() - 300),
      ).token;

      const outcome = await kit.run(goodFields(), fresh);

      expect(outcome.status).toBe('SENT');
      expect(await enquiryCount(tx)).toBe(before);
    });
  });

  it('a silent drop STILL consumes one unit of the IP budget — a bot flood trips the limiter', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      const honeypotName = formTokens.honeypotFieldName(CONTACT_FORM_ID, RENDER_AT);
      const dropped = goodFields({ [honeypotName]: 'bot' });

      // Three drops spend the whole 3/IP/hour budget…
      for (let attempt = 0; attempt < 3; attempt += 1) {
        expect((await kit.run(dropped)).status).toBe('SENT');
      }
      // …so a GENUINE submission from that IP is now refused. The bot did not run free.
      const outcome = await kit.run(goodFields());
      expect(outcome.status).toBe('RATE_LIMITED');
    });
  });

  it('a drop stays silent even when the limiter itself refuses — the bot learns nothing', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx);
      const honeypotName = formTokens.honeypotFieldName(CONTACT_FORM_ID, RENDER_AT);
      const dropped = goodFields({ [honeypotName]: 'bot' });

      const outcomes: string[] = [];
      for (let attempt = 0; attempt < 6; attempt += 1) {
        outcomes.push((await kit.run(dropped)).status);
      }
      // Every one of them is indistinguishable from a success, and none of them wrote a row.
      expect(new Set(outcomes)).toEqual(new Set(['SENT']));
      expect(await enquiryCount(tx)).toBe(before);
    });
  });
});

describe('the timing token (§5 AC 8)', () => {
  it('a token older than 24 h is TOKEN_EXPIRED — the honest "open too long" path', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx);
      const stale = formTokens.issueFormToken(
        CONTACT_FORM_ID,
        new Date(SUBMIT_AT.getTime() - 25 * 60 * 60 * 1000),
      ).token;

      const outcome = await kit.run(goodFields(), stale);

      expect(outcome.status).toBe('TOKEN_EXPIRED');
      expect(await enquiryCount(tx)).toBe(before);
    });
  });

  it('a forged or edited token is TOKEN_INVALID and writes nothing', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx);

      // THREE, not more: a forged token still SPENDS a unit of the IP budget (that is the
      // point — a token-fuzzing bot must not run free), so a fourth would trip the limiter and
      // prove nothing about the token.
      for (const forged of ['', 'v1.123.deadbeef', 'not-a-token']) {
        const outcome = await kit.run(goodFields(), forged);
        expect(outcome.status).toBe('TOKEN_INVALID');
      }
      expect(await enquiryCount(tx)).toBe(before);
    });
  });
});

describe('the rate limiter (§19.11.1, §5 AC 1 / AC 5 / AC 6)', () => {
  it('the FOURTH submission from one IP inside an hour is refused, carrying a Retry-After', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx);

      // Three different addresses, so the EMAIL bucket is never the thing that trips.
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const outcome = await kit.run(
          goodFields({ email: `sender${String(attempt)}@example.com` }),
        );
        expect(outcome.status).toBe('SENT');
      }

      const refused = await kit.run(goodFields({ email: 'sender4@example.com' }));
      expect(refused.status).toBe('RATE_LIMITED');
      if (refused.status !== 'RATE_LIMITED') throw new Error('unreachable');
      // Whole seconds until the fixed window rolls — the value the 429's Retry-After carries.
      expect(refused.retryAfterSeconds).toBeGreaterThan(0);

      expect(await enquiryCount(tx)).toBe(before + 3);
      expect(kit.breaches).toHaveLength(1);
      expect(kit.breaches[0]?.afterJson.scope).toBe('IP');
    });
  });

  it('twenty submissions from one IP: 3 succeed, 17 are refused, 17 breaches logged (§5 AC 1)', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx);

      const statuses: string[] = [];
      for (let attempt = 1; attempt <= 20; attempt += 1) {
        statuses.push(
          (await kit.run(goodFields({ email: `sender${String(attempt)}@example.com` }))).status,
        );
      }

      expect(statuses.filter((status) => status === 'SENT')).toHaveLength(3);
      expect(statuses.filter((status) => status === 'RATE_LIMITED')).toHaveLength(17);
      expect(kit.breaches).toHaveLength(17);
      expect(await enquiryCount(tx)).toBe(before + 3);
    });
  });

  it('the SIXTH submission from one EMAIL inside a day is refused', async () => {
    await inRollbackTx(async (tx) => {
      const sender = 'repeat@example.com';

      // The IP window is 3/hour, so five submissions need five DIFFERENT IPs — which is exactly
      // §19.11.1's reason for keying on both: one office behind one NAT must not lock everyone
      // out, and one address must not escape by hopping IPs.
      const emailLimiterKit = (ip: string): Harness =>
        harness(tx, { ip, primary: sharedPrimary, fallback: sharedFallback });
      const sharedPrimary = memoryCounter('upstash');
      const sharedFallback = memoryCounter('postgres');

      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const outcome = await emailLimiterKit(`198.51.100.${String(attempt)}`).run(
          goodFields({ email: sender }),
        );
        expect(outcome.status).toBe('SENT');
      }

      const refused = await emailLimiterKit('198.51.100.6').run(goodFields({ email: sender }));
      expect(refused.status).toBe('RATE_LIMITED');
    });
  });

  it('`A@b.com` and `a@b.com ` are ONE email bucket', async () => {
    await inRollbackTx(async (tx) => {
      const sharedPrimary = memoryCounter('upstash');
      const sharedFallback = memoryCounter('postgres');
      const at = (ip: string): Harness =>
        harness(tx, { ip, primary: sharedPrimary, fallback: sharedFallback });

      const spellings = [
        'Meera@Example.com',
        'meera@example.com ',
        ' MEERA@EXAMPLE.COM',
        'meera@example.com',
        'Meera@example.com  ',
      ];
      for (const [index, spelling] of spellings.entries()) {
        const outcome = await at(`198.51.100.${String(index + 1)}`).run(
          goodFields({ email: spelling }),
        );
        expect(outcome.status).toBe('SENT');
      }
      // The sixth spelling of the SAME address trips the 5/email/day window.
      const refused = await at('198.51.100.99').run(goodFields({ email: 'meera@EXAMPLE.com' }));
      expect(refused.status).toBe('RATE_LIMITED');
    });
  });

  /**
   * PHASE 14f AC 5 — THE FORGED-HEADER SUITE, REWRITTEN.
   *
   * The test that stood here was dishonest and it defended the bug. It hard-coded
   * `ip: CLIENT_IP` into the harness and then injected its "forged header" into PAYLOAD FIELDS —
   * so it stubbed the exact value it claimed to prove, never executed `clientIpFrom`, and would
   * have passed just as cheerfully against the vulnerable code. It did.
   *
   * Every test below rotates a forged value through the harness's REAL `Headers` object between
   * runs, exactly as a bot rotates one between requests, and lets the real resolver decide.
   */
  it('a forged X-REAL-IP cannot partition the bucket — the header trusted in no mode (AC 5)', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      // THE ATTACK THAT MEASURED AS A TOTAL BYPASS against the running server: rotate
      // `x-real-ip` and every request lands in a fresh bucket. Production topology (`vercel`),
      // one genuine client, ten submissions, ten different forged values.
      const kit = harness(tx, {
        proxyMode: 'vercel',
        ip: CLIENT_IP,
        primary: memoryCounter('upstash'),
        fallback: memoryCounter('postgres'),
      });

      const statuses: string[] = [];
      for (let attempt = 1; attempt <= 10; attempt += 1) {
        kit.requestHeaders.set('x-real-ip', `1.2.3.${String(attempt)}`);
        statuses.push(
          (await kit.run(goodFields({ email: `spoof${String(attempt)}@example.com` }))).status,
        );
      }

      // It trips at 3. Ten forged values are ten reads of ONE bucket, and seven refusals.
      expect(statuses.filter((status) => status === 'SENT')).toHaveLength(3);
      expect(statuses.filter((status) => status === 'RATE_LIMITED')).toHaveLength(7);
      expect(await enquiryCount(tx)).toBe(before + 3);
    });
  });

  it('a forged X-VERCEL-FORWARDED-FOR is ignored when the mode is not vercel (AC 5)', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      // Self-hosted behind a proxy that writes the standard header. Off Vercel, nothing
      // overwrites `x-vercel-forwarded-for`, so it is a string the client typed.
      const kit = harness(tx, {
        proxyMode: 'x-forwarded-for',
        ip: CLIENT_IP,
        primary: memoryCounter('upstash'),
        fallback: memoryCounter('postgres'),
      });

      const statuses: string[] = [];
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        kit.requestHeaders.set('x-vercel-forwarded-for', `1.2.3.${String(attempt)}`);
        statuses.push(
          (await kit.run(goodFields({ email: `vspoof${String(attempt)}@example.com` }))).status,
        );
      }

      expect(statuses.filter((status) => status === 'SENT')).toHaveLength(3);
      expect(statuses.filter((status) => status === 'RATE_LIMITED')).toHaveLength(3);
      expect(await enquiryCount(tx)).toBe(before + 3);
    });
  });

  it('a forged X-FORWARDED-FOR is ignored when the mode is not x-forwarded-for (AC 5)', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx, {
        proxyMode: 'vercel',
        ip: CLIENT_IP,
        primary: memoryCounter('upstash'),
        fallback: memoryCounter('postgres'),
      });

      const statuses: string[] = [];
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        kit.requestHeaders.set('x-forwarded-for', `1.2.3.${String(attempt)}`);
        statuses.push(
          (await kit.run(goodFields({ email: `fspoof${String(attempt)}@example.com` }))).status,
        );
      }

      expect(statuses.filter((status) => status === 'SENT')).toHaveLength(3);
      expect(statuses.filter((status) => status === 'RATE_LIMITED')).toHaveLength(3);
      expect(await enquiryCount(tx)).toBe(before + 3);
    });
  });

  it('the TRUSTED header IS honoured in its own mode — two genuine visitors get their own budgets', async () => {
    await inRollbackTx(async (tx) => {
      // The other half of the contract: refusing everything would also pass the tests above.
      // A real proxy's word must still partition the buckets, or the limiter is just an outage.
      const sharedPrimary = memoryCounter('upstash');
      const sharedFallback = memoryCounter('postgres');

      for (const [mode, header, subnet] of [
        ['vercel', 'x-vercel-forwarded-for', '198.51.100'],
        ['x-forwarded-for', 'x-forwarded-for', '198.51.101'],
      ] as const) {
        // A DISTINCT subnet per mode: the counters are shared across both passes of this loop,
        // so reusing an address would have the second pass inherit the first pass's spent bucket.
        const first = harness(tx, {
          proxyMode: mode,
          headers: { [header]: `${subnet}.20` },
          primary: sharedPrimary,
          fallback: sharedFallback,
        });
        for (let attempt = 1; attempt <= ENQUIRY_IP_WINDOW.limit; attempt += 1) {
          expect(
            (await first.run(goodFields({ email: `${mode}-a${String(attempt)}@e.com` }))).status,
          ).toBe('SENT');
        }
        // That visitor is spent...
        expect((await first.run(goodFields({ email: `${mode}-a4@e.com` }))).status).toBe(
          'RATE_LIMITED',
        );
        // ...and a DIFFERENT address, vouched for by the same trusted header, is unaffected.
        const second = harness(tx, {
          proxyMode: mode,
          headers: { [header]: `${subnet}.21` },
          primary: sharedPrimary,
          fallback: sharedFallback,
        });
        expect((await second.run(goodFields({ email: `${mode}-b1@e.com` }))).status).toBe('SENT');
      }
    });
  });

  it('REGRESSION (14f AC 5): rotating x-real-ip across the shared window still trips the limiter', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      // THE TEST THAT WOULD HAVE CAUGHT THE ORIGINAL BUG, in the worst mode for it: `none`, no
      // proxy, nothing believable in the request at all. Every rotation must land in the ONE
      // shared bucket, so the limiter still trips — at the shared window's ceiling, not the
      // per-visitor one. Against the vulnerable code every rotation opened a fresh bucket and
      // this loop returned nothing but SENT.
      const kit = harness(tx, {
        proxyMode: 'none',
        primary: memoryCounter('upstash'),
        fallback: memoryCounter('postgres'),
      });

      const attempts = ENQUIRY_SHARED_IP_WINDOW.limit + 3;
      const statuses: string[] = [];
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        kit.requestHeaders.set('x-real-ip', `1.2.3.${String(attempt)}`);
        statuses.push(
          (await kit.run(goodFields({ email: `rot${String(attempt)}@example.com` }))).status,
        );
      }

      expect(statuses.filter((status) => status === 'SENT')).toHaveLength(
        ENQUIRY_SHARED_IP_WINDOW.limit,
      );
      expect(statuses.filter((status) => status === 'RATE_LIMITED')).toHaveLength(3);
      expect(await enquiryCount(tx)).toBe(before + ENQUIRY_SHARED_IP_WINDOW.limit);
      // The breach names the SHARED scope, so the log says which of the two windows refused.
      expect(kit.breaches.at(-1)?.afterJson.scope).toBe('SHARED_IP');
      expect(kit.breaches.at(-1)?.ip).toBe(UNKNOWN_IP);
    });
  });

  it('THE AVAILABILITY TRAP: one visitor cannot lock the shared bucket for everybody else', async () => {
    await inRollbackTx(async (tx) => {
      // Failing closed on security must not mean failing into a self-inflicted outage. With
      // `none`, EVERY visitor shares one bucket — so if that bucket carried the per-visitor
      // 3/hour limit, three submissions would take the contact form down for the whole site.
      //
      // The guarantee: one visitor's maximum possible contribution is their ENTIRE daily email
      // budget (5/address/day — an IP-independent defence), and that is far below the shared
      // ceiling, so there is always headroom left for strangers.
      const sharedPrimary = memoryCounter('upstash');
      const sharedFallback = memoryCounter('postgres');
      const visitor = (): Harness =>
        harness(tx, { proxyMode: 'none', primary: sharedPrimary, fallback: sharedFallback });

      // Visitor A spends everything they are capable of spending, in one address's name.
      const noisy = visitor();
      for (let attempt = 1; attempt <= ENQUIRY_EMAIL_WINDOW.limit; attempt += 1) {
        expect((await noisy.run(goodFields({ email: 'noisy@example.com' }))).status).toBe('SENT');
      }
      // Their next one is refused — on EMAIL, their own budget, not the shared one.
      const spent = await noisy.run(goodFields({ email: 'noisy@example.com' }));
      expect(spent.status).toBe('RATE_LIMITED');
      expect(noisy.breaches.at(-1)?.afterJson.scope).toBe('EMAIL');

      // AND EVERYBODY ELSE IS STILL SERVED. This is the assertion that fails if the shared
      // bucket is ever given the per-visitor window again.
      for (const stranger of ['meera', 'kavya', 'julian', 'sneha', 'priya']) {
        expect((await visitor().run(goodFields({ email: `${stranger}@example.com` }))).status).toBe(
          'SENT',
        );
      }
    });
  });

  it('the shared bucket is LOUD: first use reports the topology once, not once per request', async () => {
    await inRollbackTx(async (tx) => {
      // A real deployment must not be able to sit SILENTLY in the degraded mode — that is how
      // the 14f defect survived. Once per limiter instance, so it cannot become a log flood.
      const kit = harness(tx, { proxyMode: 'none' });
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        await kit.run(goodFields({ email: `quiet${String(attempt)}@example.com` }));
      }
      expect(kit.sharedBucketReports).toHaveLength(1);
      expect(kit.sharedBucketReports[0]).toContain('TRUSTED_PROXY');

      // And an identified visitor never triggers it at all.
      const identified = harness(tx, { proxyMode: 'vercel', ip: '198.51.100.42' });
      await identified.run(goodFields({ email: 'identified@example.com' }));
      expect(identified.sharedBucketReports).toHaveLength(0);
    });
  });

  it('REDIS DOWN: the Postgres counter still enforces the limit (§5 AC 6)', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      // The REAL Postgres counter, on this transaction — not a fake. That is the whole point.
      const postgres = createRateLimitCounterStore(tx);
      const kit = harness(tx, { primary: deadCounter('upstash'), fallback: postgres });

      const statuses: string[] = [];
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        statuses.push(
          (await kit.run(goodFields({ email: `down${String(attempt)}@example.com` }))).status,
        );
      }

      expect(statuses.filter((status) => status === 'SENT')).toHaveLength(3);
      expect(statuses.filter((status) => status === 'RATE_LIMITED')).toHaveLength(2);
      expect(await enquiryCount(tx)).toBe(before + 3);
      // The degradation is reported — the limit held, but the fast path is down and it is not silent.
      expect(kit.degradations.length).toBeGreaterThan(0);
    });
  });

  it('BOTH DOWN: the write is REFUSED with an honest outcome — never waved through (§5 AC 6)', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx, {
        primary: deadCounter('upstash'),
        fallback: deadCounter('postgres'),
      });

      const outcome = await kit.run(goodFields());

      expect(outcome.status).toBe('UNAVAILABLE');
      // Nothing was written. There is no branch that allows a write when the counter is unknown.
      expect(await enquiryCount(tx)).toBe(before);
      expect(kit.emails).toHaveLength(0);
    });
  });

  it('the breach record carries the IP and a SHA-256 — never the plaintext address or the body', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        await kit.run(goodFields({ email: `breach${String(attempt)}@example.com` }));
      }

      expect(kit.breaches).toHaveLength(1);
      const record = kit.breaches[0];
      expect(record?.ip).toBe(CLIENT_IP);
      expect(record?.afterJson.emailSha256).toMatch(/^[0-9a-f]{64}$/);

      const serialised = JSON.stringify(record);
      expect(serialised).not.toContain('breach4@example.com');
      expect(serialised).not.toContain('indigo');
    });
  });
});

describe('the emails are best-effort and outside the transaction (§5 AC 7, canon §13.9)', () => {
  it('a THROWING transport leaves the enquiry committed, surfaces no error, and reports it', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx, { emailPort: fakeEmailPort({ fail: true }) });

      // No rejection reaches the caller — `sendBestEffort` cannot throw, by contract (14e).
      const outcome = await kit.run(goodFields());
      expect(outcome.status).toBe('SENT');

      // The row is COMMITTED. Losing the ack is a nuisance; losing the message is canon §13.9's
      // cardinal sin, and the visitor is never told their message failed when it did not.
      expect(await enquiryCount(tx)).toBe(before + 1);
      expect(kit.ackFailures.length).toBeGreaterThan(0);
      expect(kit.notificationFailures.length).toBeGreaterThan(0);
    });
  });

  it('a MISSING Setting.studioEmail omits the notification entirely and never invents an address', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx, { settings: { ...CONTACT_SETTINGS, studioEmail: null } });

      const outcome = await kit.run(goodFields());
      expect(outcome.status).toBe('SENT');

      // Only the acknowledgement went out. No second mail, to no invented address.
      expect(kit.emails).toHaveLength(1);
      expect(kit.emails[0]?.to).toBe('meera@example.com');
      // …and the absence is reported loudly: until phase 38 this mail is the ONLY thing that
      // puts an enquiry in front of a human.
      expect(kit.notificationFailures).toHaveLength(1);
    });
  });

  it('a Setting read that THROWS still leaves the enquiry committed and the visitor told it sent', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx, { settingsThrow: true });

      const outcome = await kit.run(goodFields());

      expect(outcome.status).toBe('SENT');
      expect(await enquiryCount(tx)).toBe(before + 1);
      expect(kit.emails).toHaveLength(0);
      expect(kit.ackFailures.length).toBeGreaterThan(0);
    });
  });
});

describe('the payload is forged until Zod says otherwise (canon §6.3)', () => {
  let kitFields: Record<string, string>;
  beforeEach(() => {
    kitFields = goodFields();
  });

  it('refuses a missing or malformed email — the ONE required identity', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);

      // A fresh IP per attempt: an invalid payload still spends a unit of the IP budget (§2A's
      // order of operations puts the limiter BEFORE validation, deliberately), so four attempts
      // from one IP would trip the limiter and stop testing the schema.
      for (const [index, email] of ['', 'not-an-email', 'a@', '@b.com'].entries()) {
        const outcome = await harness(tx, { ip: `192.0.2.${String(index + 1)}` }).run({
          ...kitFields,
          email,
        });
        expect(outcome.status).toBe('INVALID');
        if (outcome.status !== 'INVALID') throw new Error('unreachable');
        expect(outcome.fieldErrors['email']).toBeDefined();
      }
      expect(await enquiryCount(tx)).toBe(before);
    });
  });

  it('refuses a message over 2,000 characters and an empty one', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);

      const tooLong = await kit.run({ ...kitFields, message: 'x'.repeat(2001) });
      expect(tooLong.status).toBe('INVALID');

      const empty = await kit.run({ ...kitFields, message: '   ' });
      expect(empty.status).toBe('INVALID');
    });
  });

  it('accepts a message of exactly 2,000 characters — the boundary is inclusive', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      const outcome = await kit.run({ ...kitFields, message: 'x'.repeat(2000) });
      expect(outcome.status).toBe('SENT');
    });
  });

  it('refuses a topic that is not one of the seven published ones', async () => {
    await inRollbackTx(async (tx) => {
      const before = await enquiryCount(tx);
      const kit = harness(tx);
      const outcome = await kit.run({ ...kitFields, topic: 'Refund me now' });
      expect(outcome.status).toBe('INVALID');
      expect(await enquiryCount(tx)).toBe(before);
    });
  });

  it('accepts a submission with NO topic and NO name — only the email is required', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      const outcome = await kit.run({
        email: 'quiet@example.com',
        message: 'One question about the blue one.',
      });
      expect(outcome.status).toBe('SENT');

      const rows = await enquiryRows(tx);
      const row = rows[rows.length - 1];
      expect(row?.senderName).toBeNull();
      expect(row?.topic).toBeNull();
      expect(row?.senderEmail).toBe('quiet@example.com');
    });
  });

  it('refuses a `?ref` that is not a slug rather than querying with it', async () => {
    await inRollbackTx(async (tx) => {
      const kit = harness(tx);
      const outcome = await kit.run({ ...kitFields, ref: "'; DROP TABLE Product; --" });
      expect(outcome.status).toBe('INVALID');
    });
  });
});
