import 'server-only';

import type { EmailMessage, EmailPort, EmailSendResult } from '@repo/core';
import { env } from '@repo/env';

/**
 * adapters/resend/email-port — the SMALLEST implementation of `core/email`'s `EmailPort`
 * (phase 14e §2E). This is the only file in the repository that names Resend
 * (`tests/core/core-purity.test.ts` already forbids the name inside `core/`).
 *
 * NOT here, and not to be added here: Broadcasts, bounce handling, Inngest retries, a template
 * library, a React Email component set, attachments, scheduling, tags. All of that is PHASE 27.
 * One message, one POST, plain text.
 *
 * No `resend` SDK: one `fetch` against the documented REST endpoint keeps the dependency
 * surface at zero, the same ruling `adapters/upstash/client.ts` made for Redis.
 *
 * UNTIL A REAL ACCOUNT EXISTS the env values stay on their honest UNCONFIGURED default and
 * every send resolves `{ ok: false, reason: 'unconfigured' }` — a REFUSAL, never a pretence of
 * delivery, and never a throw. That is correct current state, not a defect (the hard rules):
 * `sendBestEffort` reports it and the visitor's message is already safely committed.
 */

/** A 5 s ceiling: an acknowledgement is a courtesy and must never hold a request open. */
const SEND_TIMEOUT_MS = 5000;

const API_URL = 'https://api.resend.com/emails';

const API_KEY = env.RESEND_API_KEY;
const FROM = env.RESEND_FROM_EMAIL;

/** False on the UNCONFIGURED defaults — every send then refuses honestly. */
export const isConfigured = API_KEY !== 'unconfigured' && FROM !== 'unconfigured';

export const resendEmailPort: EmailPort = {
  name: 'resend',

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!isConfigured) return { ok: false, reason: 'unconfigured' };

    let response: Response;
    try {
      response = await fetch(API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${API_KEY}`,
          'Content-Type': 'application/json',
        },
        // `text` only — no `html` key. §19.6.2: the echoed enquiry is the visitor's own words
        // and a plain-text part cannot carry an element they did not author.
        //
        // `reply_to` is Resend's spelling of `Reply-To` and is set for exactly one message:
        // the studio's enquiry notification, so Aarti's "Reply" reaches the CUSTOMER and not
        // her own sending domain (RELEASE-PLAN D2). Omitted entirely when the message does not
        // ask for it — an explicit `undefined` would serialise away, but leaving the key out
        // says what we mean. `core/email` has already stripped CR/LF from the value.
        body: JSON.stringify({
          from: FROM,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(message.replyTo === undefined ? {} : { reply_to: message.replyTo }),
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch (cause) {
      return { ok: false, reason: cause instanceof Error ? cause.message : 'fetch failed' };
    }

    if (!response.ok) return { ok: false, reason: `HTTP ${response.status}` };

    // The response body is `{ id }` on success. A malformed body is not worth a throw — the
    // mail went out either way, and we simply do not know its id.
    try {
      const body = (await response.json()) as { id?: unknown };
      return { ok: true, providerMessageId: typeof body.id === 'string' ? body.id : null };
    } catch {
      return { ok: true, providerMessageId: null };
    }
  },
};
