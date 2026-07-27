import 'server-only';

import { UNKNOWN_IP } from '@repo/core';
import { env, type TrustedProxy } from '@repo/env';
import { headers } from 'next/headers';

/**
 * The request context a public mutation is allowed to know about (phase 14e §2A/§2C, corrected
 * by phase 14f AC 5).
 *
 * THE ATTACK THIS FILE EXISTS TO STOP. Every forwarding header is a string the CLIENT typed.
 * `X-Forwarded-For` is a list whose left-hand end the client writes; `X-Real-IP` and
 * `X-Vercel-Forwarded-For` are single values any client can set on a request. A rate limiter
 * keyed on any of them, unconditionally, is not a limiter: a bot sends `1.2.3.1`, then `1.2.3.2`,
 * and every request lands in a fresh bucket.
 *
 * A forwarding header is worth something ONLY when a proxy WE CONTROL overwrites it before the
 * request reaches us. That is not something this code can detect at runtime — it is a fact about
 * the deployment, so it is DECLARED, once, as `TRUSTED_PROXY`:
 *
 *   'none'            → NO forwarding header is believed. Nothing. (The default, and correct
 *                       for local development, which has no proxy.)
 *   'vercel'          → `x-vercel-forwarded-for` only. On Vercel — the locked host — the
 *                       platform OVERWRITES it, so it is authoritative there and forgeable
 *                       nowhere else.
 *   'x-forwarded-for' → `x-forwarded-for` only, leftmost entry. SEE THE TOPOLOGY WARNING BELOW.
 *
 * **`x-real-ip` IS NEVER TRUSTED, IN ANY MODE.** It was trusted unconditionally before 14f AC 5,
 * and that was the defect: measured against the running production server, six submissions with
 * a rotating `x-real-ip` never once tripped the limiter, and a ten-submission run wrote ten
 * `EnquiryMessage` rows. There is no mode in which it comes back.
 *
 * WHY ONE SETTING AND NOT A FLAG PER HEADER. The bug was not that a header was mis-parsed; it
 * was that three headers were governed by three different, implicit rules and only one of them
 * had a switch on it. One closed enum, one lookup, one decision — a reader can see the whole
 * trust boundary in the table below and there is nowhere for a second rule to hide.
 *
 * **THE TOPOLOGY WARNING ON `'x-forwarded-for'`.** We take the LEFTMOST entry, which is correct
 * for a proxy that OVERWRITES the header with the client's address (the common nginx
 * `proxy_set_header X-Forwarded-For $remote_addr` setup). A proxy that APPENDS instead leaves
 * the leftmost entry client-controlled, and this mode MUST NOT be used behind one — use
 * `'none'` there until someone adds an append-aware mode deliberately. Vercel is the locked
 * host (canon §3), so the shipped deployment uses `'vercel'` and never this mode.
 *
 * WHEN NOTHING IS BELIEVABLE we return `null` rather than inventing an address, and the caller
 * substitutes `UNKNOWN_IP` — ONE bucket shared by everyone unidentified. That bucket has its own
 * far more permissive window (`ENQUIRY_SHARED_IP_WINDOW`), because a shared bucket on the per-IP
 * limit would lock the whole site's contact form out after three submissions: failing closed on
 * security must not mean failing into a self-inflicted outage.
 */

/**
 * THE WHOLE TRUST BOUNDARY, in one table. A header not named here is never read for an address,
 * and `x-real-ip` is deliberately absent from every row.
 */
const TRUSTED_HEADER_BY_MODE: Record<TrustedProxy, string | null> = {
  none: null,
  vercel: 'x-vercel-forwarded-for',
  'x-forwarded-for': 'x-forwarded-for',
};

/** The bucket used when no proxy vouched for an address. Shared — see the window it gets. */
export { UNKNOWN_IP };

export type RequestContext = {
  /** Never `null` at the limiter: `UNKNOWN_IP` stands in and shares one bucket. */
  readonly ip: string;
  readonly userAgent: string | null;
};

/**
 * Pure, and unit-tested through REAL `Headers` objects in every mode (14f AC 5). `read` is
 * whatever header bag the caller has — `Headers`, a `Map`, a plain lookup.
 *
 * `mode` is REQUIRED and has no default. The previous signature defaulted its trust argument,
 * and a defaulted trust argument is how a call site quietly ends up on a path nobody chose.
 * Every caller now names the deployment contract it is honouring.
 */
export function clientIpFrom(
  read: (name: string) => string | null,
  mode: TrustedProxy,
): string | null {
  const trustedHeader = TRUSTED_HEADER_BY_MODE[mode];
  // 'none': no proxy is in front of us, so no header is evidence of anything. Stop here.
  if (trustedHeader === null) return null;

  const value = read(trustedHeader);
  if (value === null) return null;
  return leftmostEntry(value);
}

/**
 * The first entry of a possibly-comma-separated header. This is only ever reached for a header
 * our own proxy OVERWRITES, so its leftmost entry is the address that proxy identified — see the
 * topology warning in the header comment for the case where that is not true.
 */
function leftmostEntry(headerValue: string): string | null {
  const entries = headerValue
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  return entries[0] ?? null;
}

/** Read on the SERVER, from `headers()`. A client-supplied value never reaches this. */
export async function readRequestContext(): Promise<RequestContext> {
  const bag = await headers();
  const read = (name: string) => bag.get(name);
  return {
    ip: clientIpFrom(read, env.TRUSTED_PROXY) ?? UNKNOWN_IP,
    userAgent: bag.get('user-agent'),
  };
}
