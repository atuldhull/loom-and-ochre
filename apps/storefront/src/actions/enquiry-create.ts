import 'server-only';

import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import { resendEmailPort } from '@repo/adapter-resend/email-port';
import { upstashCounterStore } from '@repo/adapter-upstash/counter';
import {
  createFormTokenService,
  createRateLimiter,
  ENQUIRY_MESSAGE_MAX_LENGTH,
  isEnquiryTopic,
  RateLimiterUnavailableError,
  RateLimitExceededError,
  renderEnquiryAcknowledgement,
  renderEnquiryNotification,
  sendBestEffort,
  type EmailPort,
  type FormTokenService,
  type RateLimiter,
} from '@repo/core';
import { rateLimitCounterStore } from '@repo/db/repositories/rate-limit-counter';
import {
  findProductBySlug,
  insertEnquiryMessage,
  type EnquiryProductRef,
} from '@repo/db/repositories/enquiry-repo';
import { settingsRepository, type ContactSettings } from '@repo/db/repositories/settings';
import { env } from '@repo/env';
import { z } from 'zod';

// The wire shape lives in a CLIENT-SAFE module and the server imports it, not the other way
// round: a `'use server'` file may export only async functions, and this file is `server-only`,
// so neither of them can be where the form's initial state constant lives.
import type { EnquiryOutcome } from '../lib/enquiry/form-state';
import {
  reportEnquiryAcknowledgementFailed,
  reportEnquiryNotificationFailed,
  reportRateLimitBreach,
  reportRateLimiterDegraded,
  reportUnknownIpBucket,
} from '../lib/observability';
import { enforce } from '../lib/rate-limit';
import { mutation as productionMutation, type Ctx } from './_mutation';
import { readRequestContext, UNKNOWN_IP } from './_request-context';

/**
 * actions/enquiry-create — `enquiry.create`, THE FIRST SERVER ACTION IN THE REPOSITORY
 * (phase 14f §2A; FLOW-12; PRD §5.1.24, §19.11.1, §19.11.2, §19.6.2; canon §13.9).
 *
 * It COMPOSES 14e's parts; it rebuilds none of them. The whole write is:
 *
 *   read the TRUSTED ip  ->  verifyFormToken  ->  consume the rate-limit budget  ->  decide
 *      ->  mutation() { one EnquiryMessage + one AuditLog, ONE transaction }
 *      ->  (outside the transaction, best-effort) the acknowledgement + the studio notification
 *
 * THE FIVE RULES THAT MAKE THIS FILE WHAT IT IS:
 *
 *  1. **The payload is FORGED** (`_context.md` §6.3). Every field goes through Zod. The IP comes
 *     from `headers()` and never from the body; the `productId` comes from a SERVER-SIDE slug
 *     lookup and never from the body; `sentAt` is the server clock and never from the body.
 *  2. **A silent drop is a 200 with the normal success UI and writes nothing** (§19.11.2). A bot
 *     that fills the honeypot or submits in under 1.5 s learns exactly nothing — but it STILL
 *     SPENDS one unit of the IP budget, so a flood trips the limiter instead of running free
 *     behind a wall of 200s (§5 AC 2).
 *  3. **The limiter never waves a write through.** Redis down ⇒ the Postgres counter; both down
 *     ⇒ an honest refusal (`RateLimiterUnavailableError`). There is no third branch.
 *  4. **The order reference is NEVER verified at submit time** (FLOW-12 A1). That is a SECURITY
 *     rule: "that email doesn't match that order" is an enumeration oracle against `LO-xxxxx`.
 *     We store the text and stop.
 *  5. **The emails are best-effort and OUTSIDE the transaction** (canon §13.9). A Resend outage
 *     must not roll the enquiry back, must not 500, and must not tell the visitor it failed —
 *     the row is committed before a mail is even rendered, and the failure goes to Sentry.
 *     Losing the ack is a nuisance; losing the message is the worst bug in this build.
 *
 * NO CAPTCHA and NO CHALLENGE, here or anywhere on this route. WCAG 2.2 3.3.8 is satisfied by
 * there being no test at all. `core/spam`'s `ChallengePort` seam stays empty (14e §2D).
 */

/** The form's id — the honeypot name and the token signature are both bound to it. */
export const CONTACT_FORM_ID = 'contact';

/**
 * THE `enquiry.create` INPUT SCHEMA, AS SHIPPED.
 *
 * What it accepts is deliberately small, and what it REFUSES TO CONTAIN matters as much:
 * there is no `productId`, no `sentAt`, no `ip`, no `currency` and no `topicId` — a client that
 * sends any of them has them stripped by the parse and they never reach the handler (proven by
 * `_mutation`'s own "extra client-supplied keys are stripped" test).
 */
export const EnquiryCreateSchema = z.object({
  /**
   * THE ONLY REQUIRED IDENTITY (§5.1.24 section 3). Without it there is nobody to reply to.
   *
   * TRIMMED BEFORE IT IS JUDGED. A pasted address arrives with a trailing space more often than
   * anyone would like, and refusing `meera@example.com ` would be refusing a real person for a
   * character they cannot see. The rate limiter already collapses `A@b.com` and `a@b.com ` into
   * one bucket (14e §2C); the schema must not disagree with it about what one address is.
   * Stored as typed (minus the whitespace) — `senderEmail` is `citext`, so case is not an issue.
   */
  email: z.string().trim().pipe(z.email().max(254)),
  /** Optional: someone who would rather not give a name still deserves a reply. */
  name: z
    .string()
    .max(120)
    .transform((value) => value.trim())
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
  /** One of the seven §5.1.24 labels, or nothing. An unrecognised value is refused, not stored. */
  topic: z
    .string()
    .refine(isEnquiryTopic, { message: 'not one of the published topics' })
    .nullable()
    .default(null),
  /** §5.1.24: capped at 2,000 characters, and the cap is enforced HERE, server-side. */
  message: z.string().trim().min(1).max(ENQUIRY_MESSAGE_MAX_LENGTH),
  /**
   * Optional phone number, for a buyer who would rather be called (US buyers often do). There is no
   * phone column on an enquiry, so it is appended to the stored message as a plain line; digits,
   * spaces and + ( ) - . only.
   */
  phone: z
    .string()
    .max(40)
    .transform((value) => value.trim())
    .refine((value) => value === '' || /^[0-9+().\-\s]{7,40}$/.test(value), {
      message: 'Use digits, spaces and + ( ) - only, like (201) 555-0123.',
    })
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
  /** `LO-xxxxx`, as typed. Stored verbatim, never resolved, never validated (FLOW-12 A1). */
  orderNumber: z
    .string()
    .max(64)
    .transform((value) => value.trim())
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
  /**
   * `?ref` — A PRODUCT SLUG, resolved server-side to an id (FLOW-12.4). It is NOT the
   * order-status page's `?ref={signedToken}` (`AC-CONT-04`): that page is phase 28 and the
   * param collision is flagged in the 14f report. A slug that matches nothing attaches nothing.
   */
  ref: z
    .string()
    .max(200)
    .regex(/^[a-z0-9-]*$/, { message: 'a slug is lower-kebab-case' })
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
});

export type EnquiryCreateInput = z.infer<typeof EnquiryCreateSchema>;

export type EnquiryDeps = {
  readonly mutation: typeof productionMutation;
  readonly rateLimiter: RateLimiter;
  readonly formTokens: FormTokenService;
  readonly emailPort: EmailPort;
  readonly readContext: () => Promise<{ ip: string; userAgent: string | null }>;
  readonly readContactSettings: () => Promise<ContactSettings>;
  /**
   * The shop name for the two emails (34g). OPTIONAL so the existing deps literals need no change;
   * production supplies `settingsRepository.brandName()` (below), read LIVE at send time so a
   * renamed shop signs the next email with no rebuild. `brandName()` never throws and never returns
   * empty — it falls back to the seeded example — so the mail always has a name.
   */
  readonly readBrandName?: () => Promise<string>;
  readonly now: () => Date;
  readonly reportAckFailure: (reason: string) => void;
  readonly reportNotificationFailure: (reason: string) => void;
};

/** The raw, unvalidated submission. Every field is a string because every field came off a form. */
export type EnquirySubmission = {
  readonly fields: Readonly<Record<string, string>>;
  /** The signed render token (`core/spam`). Absent/edited ⇒ `TOKEN_INVALID`. */
  readonly formToken: string;
};

const defaultFormTokens = createFormTokenService(nodeCryptoHash, env.FORM_HONEYPOT_PEPPER);

const defaultRateLimiter = createRateLimiter({
  hash: nodeCryptoHash,
  primary: upstashCounterStore,
  fallback: rateLimitCounterStore,
  reportBreach: reportRateLimitBreach,
  reportDegraded: reportRateLimiterDegraded,
  // The misconfiguration alarm (14f AC 5). Once per process, on first shared-bucket use.
  reportSharedBucket: reportUnknownIpBucket,
});

export const defaultEnquiryDeps: EnquiryDeps = {
  mutation: productionMutation,
  rateLimiter: defaultRateLimiter,
  formTokens: defaultFormTokens,
  emailPort: resendEmailPort,
  readContext: readRequestContext,
  readContactSettings: () => settingsRepository.getContactSettings(),
  readBrandName: () => settingsRepository.brandName(),
  now: () => new Date(),
  reportAckFailure: reportEnquiryAcknowledgementFailed,
  reportNotificationFailure: reportEnquiryNotificationFailed,
};

/**
 * The factory the repo's `createX(deps)` convention already uses — and the seam the integration
 * tests drive: a savepoint-bound `mutation`, a fake clock, a throwing email port, a Redis that
 * is "down". Production gets `createEnquiry` below.
 */
export function createEnquiryAction(deps: EnquiryDeps) {
  return async function enquiryCreate(submission: EnquirySubmission): Promise<EnquiryOutcome> {
    const now = deps.now();

    // 1. THE TRUSTED IP. `_request-context` believes ONLY the header the deployment's declared
    //    `TRUSTED_PROXY` mode names, so a forged `x-real-ip`, `x-vercel-forwarded-for` or
    //    `x-forwarded-for` cannot partition the bucket (14f AC 5). Where no proxy vouched for an
    //    address the visitor joins the shared `UNKNOWN_IP` bucket, which has its own far wider
    //    window so one stranger cannot lock the form for everyone. Nothing in the payload can
    //    influence this line.
    const context = await deps.readContext();
    const ip = context.ip || UNKNOWN_IP;

    // 2. THE SPAM VERDICT. The honeypot field's name ROTATES per day bucket, so it is looked up
    //    under the name that was RENDERED — derived from the TOKEN's own issue time, never from
    //    `now`. A form rendered at 23:59:59 and submitted at 00:00:01 crosses the bucket, and
    //    reading it under today's name would score every such submission as an empty honeypot.
    const honeypotName = deps.formTokens.honeypotFieldNameForToken(
      CONTACT_FORM_ID,
      submission.formToken,
    );
    const honeypotValue = honeypotName === null ? '' : (submission.fields[honeypotName] ?? '');
    const verdict = deps.formTokens.verifyFormToken(
      CONTACT_FORM_ID,
      submission.formToken,
      honeypotValue,
      now,
    );

    const submittedEmail = submission.fields['email'] ?? '';
    const silentDrop =
      !verdict.ok && (verdict.reason === 'HONEYPOT_FILLED' || verdict.reason === 'TOO_FAST');

    // 3. CONSUME THE BUDGET — before deciding anything, and on EVERY path (§2A's order of
    //    operations). A silent drop costs a unit of the IP budget precisely so a bot flood
    //    trips the limiter rather than running free behind a wall of 200s (§5 AC 2).
    //
    //    The email bucket is keyed on a SHA-256 of whatever was submitted; a drop with no valid
    //    address shares one strict bucket rather than a loose one. The address itself never
    //    leaves `core/spam` in plaintext (constraint 5).
    //    THE ONE GUARD is `enforce('CONTACT', …)` (phase 49B §2.2/§2.3). For CONTACT it DELEGATES
    //    to `deps.rateLimiter` — `core/spam`'s limiter, which carries §19.11.1's contact numbers
    //    (identical to `WRITE_LIMITS.CONTACT`, asserted), the phase-14f shared-`UNKNOWN_IP`
    //    availability bucket and the email-fingerprint PII rule. The delegate throws the SAME error
    //    types, so the handling below is unchanged. The `rateLimit: 'CONTACT'` descriptor on the
    //    `mutation()` spec declares the endpoint at the type level, and the coverage lint proves
    //    this body reaches `enforce(...)`.
    try {
      await enforce(
        'CONTACT',
        { IP: ip, EMAIL: submittedEmail },
        { delegate: deps.rateLimiter, now: () => now },
      );
    } catch (error) {
      // A silent drop stays silent whatever the limiter said. Nothing is written on this path,
      // so nothing is waved through — and the bot still cannot tell a drop from a success.
      if (silentDrop) return successShape(submittedEmail, submission.fields['message'] ?? '');
      if (error instanceof RateLimitExceededError) {
        return { status: 'RATE_LIMITED', retryAfterSeconds: error.retryAfterSeconds };
      }
      // Redis AND Postgres are both unreachable. REFUSE, honestly. Never wave the write through.
      if (error instanceof RateLimiterUnavailableError) return { status: 'UNAVAILABLE' };
      throw error;
    }

    // 4. DECIDE.
    if (!verdict.ok) {
      // A filled honeypot or a sub-1.5 s submission: HTTP 200, the normal success UI, ZERO rows.
      if (silentDrop) return successShape(submittedEmail, submission.fields['message'] ?? '');
      // A validly-signed token older than 24 h. This is a STALE TAB and a real human — the copy
      // says so and never accuses anyone, and 14f's form does not clear the textarea (§5 AC 8).
      if (verdict.reason === 'TOKEN_EXPIRED') return { status: 'TOKEN_EXPIRED' };
      // Forged, edited, or issued for another form. Unreachable for an honest visitor.
      return { status: 'TOKEN_INVALID' };
    }

    // 5. VALIDATE. Everything above ran on raw strings; from here the payload is parsed or it
    //    is refused. The `mutation()` wrapper parses it AGAIN through the same schema — that is
    //    deliberate, not redundant: the wrapper is the trust boundary and must not depend on a
    //    caller having been careful. This parse exists to produce FIELD-LEVEL messages.
    const parsed = EnquiryCreateSchema.safeParse({
      email: submission.fields['email'] ?? '',
      name: submission.fields['name'] ?? '',
      topic: submission.fields['topic'] ?? null,
      message: submission.fields['message'] ?? '',
      phone: submission.fields['phone'] ?? '',
      orderNumber: submission.fields['orderNumber'] ?? '',
      ref: submission.fields['ref'] ?? '',
    });
    if (!parsed.success) return { status: 'INVALID', fieldErrors: fieldErrorsOf(parsed.error) };
    const input = parsed.data;

    // 6. THE WRITE — one `EnquiryMessage` + one `AuditLog`, ONE transaction, through 14e's
    //    wrapper. There is no second write path (D4 / SM-01).
    const write = deps.mutation(
      { name: 'enquiry.create', capability: 'public', schema: EnquiryCreateSchema, rateLimit: 'CONTACT' },
      async (ctx: Ctx, validated: EnquiryCreateInput) => {
        // FLOW-12.4: `?ref` is resolved SERVER-SIDE, by slug, inside the same transaction. An
        // unknown slug attaches nothing and is NOT an error (§5 AC 4).
        const product: EnquiryProductRef | null =
          validated.ref === null ? null : await findProductBySlug(ctx.tx, validated.ref);

        const record = await insertEnquiryMessage(ctx.tx, {
          // §19.6.2: stored as PLAIN TEXT, verbatim. Never linkified — enquiry spam gets no SEO.
          bodyText:
            validated.phone === null
              ? validated.message
              : `${validated.message}\n\nPhone: ${validated.phone}`,
          // The SERVER clock, shared with the audit row so the two can never disagree.
          sentAt: ctx.now,
          senderEmail: validated.email,
          senderName: validated.name,
          topic: validated.topic,
          productId: product?.id ?? null,
          // FLOW-12 A1: stored, never resolved, never confirmed or denied.
          orderRefText: validated.orderNumber,
        });

        ctx.audit({
          entityType: 'EnquiryMessage',
          entityId: record.id,
          // WHAT THE LEDGER RECORDS, AND WHAT IT MUST NOT. The topic, the thread and the piece
          // are facts about the routing. The BODY and the ADDRESS are not written here: the row
          // itself holds them, and copying a stranger's words into an append-only ledger that
          // can never be edited or deleted is more PII than canon requires (constraint 5).
          afterJson: {
            threadId: record.threadId,
            threadType: record.threadType,
            direction: record.direction,
            authorType: record.authorType,
            topic: validated.topic,
            productId: product?.id ?? null,
            hasOrderRef: validated.orderNumber !== null,
            hasSenderName: validated.name !== null,
            bodyLength: validated.message.length,
          },
        });

        return { record, product };
      },
    );

    const { product } = await write(input);

    // 7. THE EMAILS — OUTSIDE the transaction, best-effort, after the row is COMMITTED.
    //    `sendBestEffort` never rejects and never throws (14e's contract), so a dead transport
    //    cannot reach the visitor and cannot un-commit anything (canon §13.9).
    await sendEnquiryEmails(deps, input, product);

    return successShape(input.email, input.message);
  };
}

/** A genuine success and a silent drop return the SAME shape. That is the point (§5 AC 2). */
function successShape(email: string, messageText: string): EnquiryOutcome {
  return { status: 'SENT', email, messageText };
}

/** One message per field, for the form's own error region. Never the raw Zod dump. */
function fieldErrorsOf(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && errors[field] === undefined) {
      errors[field] = issue.message;
    }
  }
  return errors;
}

/**
 * The acknowledgement to the SENDER, and the notification to the STUDIO (RELEASE-PLAN D2).
 *
 * EXACTLY ONE ACK PER SUBMISSION (`AC-CONT-02`) — one call, no retry loop, no second send on a
 * re-render. Both go through `sendBestEffort`, so this function cannot throw: it is called after
 * the commit and its failure mode is a Sentry line, never a rolled-back enquiry.
 *
 * **The D2 notification is OMITTED ENTIRELY when `Setting.studioEmail` is absent.** There is
 * nowhere to send it and we never invent an address (AC 14) — exactly as FLOW-12 omits any
 * handoff whose `Setting` is missing.
 */
async function sendEnquiryEmails(
  deps: EnquiryDeps,
  input: EnquiryCreateInput,
  product: EnquiryProductRef | null,
): Promise<void> {
  // A `Setting` read that throws must not take down a committed enquiry either. The visitor's
  // message is safe; the mails are the courtesy.
  let settings: ContactSettings;
  try {
    settings = await deps.readContactSettings();
  } catch (error) {
    deps.reportAckFailure(
      `contact settings unreadable: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }

  const origin = env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, '');
  // 34g / NN-07: the shop name is a `Setting`, read LIVE here, not the deleted brand env var.
  const brandName = await (deps.readBrandName ?? (() => settingsRepository.brandName()))();

  await sendBestEffort(
    deps.emailPort,
    renderEnquiryAcknowledgement({
      to: input.email,
      brandName,
      // The mail is signed by a person. `Setting.artisanName` is 10a's row; "The studio" is the
      // honest neutral when it is missing — never an invented name.
      artisanName: 'The studio',
      // The SAME two Setting rows the page published. One source, so the page and the mail can
      // never quote different promises (FLOW-12.6). An absent row yields an empty line rather
      // than a fabricated SLA.
      slaLine: settings.enquirySlaLine ?? '',
      studioHoursLine: settings.studioHoursLine ?? '',
      topicLabel: input.topic,
      messageText: input.message,
    }),
    deps.reportAckFailure,
  );

  if (settings.studioEmail === null) {
    // Not a failure — a fact. Until phase 38 ships the inbox this mail is the only thing that
    // puts an enquiry in front of a human, so the absence is reported rather than swallowed.
    deps.reportNotificationFailure('Setting.studioEmail is absent — no address to notify');
    return;
  }

  await sendBestEffort(
    deps.emailPort,
    renderEnquiryNotification({
      to: settings.studioEmail,
      brandName,
      senderEmail: input.email,
      senderName: input.name,
      topicLabel: input.topic,
      messageText: input.message,
      productSlug: product?.slug ?? null,
      productUrl: product === null ? null : `${origin}/products/${product.slug}`,
    }),
    deps.reportNotificationFailure,
  );
}

/** The production action. One instance, one write path (D4 / SM-01). */
export const createEnquiry = createEnquiryAction(defaultEnquiryDeps);
