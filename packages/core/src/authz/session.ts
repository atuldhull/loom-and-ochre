import { z } from 'zod';

import type { AdminFactors } from './factors';
import { GUARDED_ACTION_CLASSES } from './guarded-actions';

/**
 * core/authz/session — the PURE half of the admin session (phase 31b §2.1).
 *
 * Everything here is a value in and a value out: the cookie's attribute string, the Zod parse of
 * `Session.factorsJson`, the deterministic "is this a new device?" rule and the `SEC-232` drift
 * rule. No database, no HTTP, no env, no clock, no `any` — and, per 31a's ruling on
 * `packages/core/tsconfig.json` (`lib: ["ES2022"], types: []`), **no `node:crypto`**: the token
 * bytes and the SHA-256 are minted in `apps/console/src/server/session.ts` through Web Crypto,
 * which is where phase 30d already put them and where the coverage gate is already aimed.
 *
 * WHY THE COOKIE STRING LIVES HERE. §2.1 asks that cookie shape, hashing and rotation live in
 * exactly one place. The attribute string is the half of that which is pure, so it is written
 * once, here, and the console's `adminSessionSetCookieHeader` is a one-line binding of it to the
 * console's TTL. There is no second spelling of `__Host-admin_session` in the build.
 */

/** `SEC-230`: `__Host-` implies host-only, `Path=/` and `Secure`. There is one cookie name. */
export const ADMIN_SESSION_COOKIE_NAME = '__Host-admin_session';

/**
 * `HttpOnly; Secure; SameSite=Strict; Path=/` — and **no `Domain` attribute, ever**
 * (`SEC-230`, `FR-ADMIN-031`). A `Domain=.{{BRAND}}.com` would hand the admin cookie to every
 * XSS on the public storefront. `SameSite=Strict` is CSRF defence 2 of AC-S7.
 *
 * `Max-Age` mirrors the ABSOLUTE TTL and is a convenience for the browser only: the authority on
 * expiry is `Session.expiresAt`, checked server-side on every request, because a cookie's
 * lifetime is a client-side claim.
 */
export function adminSessionCookieAttributes(maxAgeSeconds: number): string {
  return `Max-Age=${String(maxAgeSeconds)}; HttpOnly; Secure; SameSite=Strict; Path=/`;
}

export function adminSessionCookieValue(rawToken: string, maxAgeSeconds: number): string {
  return `${ADMIN_SESSION_COOKIE_NAME}=${rawToken}; ${adminSessionCookieAttributes(maxAgeSeconds)}`;
}

/** The same cookie, same attributes, already expired — the sign-out half of the pair. */
export function adminSessionClearedCookieValue(): string {
  return `${ADMIN_SESSION_COOKIE_NAME}=; ${adminSessionCookieAttributes(0)}`;
}

/**
 * `Session.factorsJson` AT THE TRUST BOUNDARY (`_context.md` §6 rule 12).
 *
 * `evaluateAdminAction` trusts `factors.passkey` and `factors.stepUpAt[class]` completely — they
 * are the two inputs that turn a deny into an allow — and the gate is a pure function that
 * validates neither's SHAPE. A `factorsJson` that reached the row malformed (an older mint, a
 * hand-edited row, a future bug) must therefore be refused HERE, before the gate ever sees it.
 *
 * `stepUpAt` accepts `null` as well as an object because phase 30d's mint wrote
 * `stepUpAt: null`; both mean "no class has ever been stepped up", and both become `{}`.
 * An unknown key — a tenth action class that does not exist — fails the parse rather than being
 * silently stripped, because a row carrying one is a row nothing in this build wrote.
 */
const StepUpAtSchema = z
  // `partialRecord`, not `record`: a record keyed by an enum is EXHAUSTIVE in Zod 4 — plain
  // `z.record` would demand an entry for all nine classes and reject the empty map that every
  // fresh session carries. Unknown keys are still refused.
  .union([z.null(), z.partialRecord(z.enum(GUARDED_ACTION_CLASSES), z.string())])
  .transform((value) => value ?? {});

const AdminFactorsSchema = z.object({
  google: z.boolean(),
  passkey: z.boolean(),
  stepUpAt: StepUpAtSchema,
  pendingChallenge: z.string().optional(),
  pendingChallengeExpiresAt: z.string().optional(),
});

/**
 * What an unparseable `factorsJson` becomes. DEFAULT DENY, stated as a value: no Google, no
 * passkey, no step-up. Every guarded action and every mutation is refused, and the only names
 * that still work are `BOOTSTRAP_ALLOWED`'s — which is the correct outcome for a session whose
 * factors we cannot read: she can sign out and she can re-assert a passkey, and nothing else.
 */
export const DENIED_FACTORS: AdminFactors = Object.freeze({
  google: false,
  passkey: false,
  stepUpAt: Object.freeze({}),
});

/** Never throws. A row we cannot read is a row with no factors, not a 500 on the auth path. */
export function parseAdminFactors(value: unknown): AdminFactors {
  const parsed = AdminFactorsSchema.safeParse(value);
  if (!parsed.success) return DENIED_FACTORS;

  const { google, passkey, stepUpAt, pendingChallenge, pendingChallengeExpiresAt } = parsed.data;
  return {
    google,
    passkey,
    stepUpAt,
    // `exactOptionalPropertyTypes` is on: an absent key and a key set to `undefined` are
    // different things, and only the first is what `AdminFactors` declares.
    ...(pendingChallenge === undefined ? {} : { pendingChallenge }),
    ...(pendingChallengeExpiresAt === undefined ? {} : { pendingChallengeExpiresAt }),
  };
}

/** `factorsJson` with every step-up forgotten — `SEC-232`'s consequence, as a pure value. */
export function withoutStepUp(factors: AdminFactors): AdminFactors {
  return { ...factors, stepUpAt: {} };
}

const IPV6_GROUPS = 8;
const IPV6_PREFIX_GROUPS = 3; // /48
const IPV4_OCTETS = 4;
const IPV4_PREFIX_OCTETS = 3; // /24

function ipv4PrefixOrNull(ip: string): string | null {
  const octets = ip.split('.');
  if (octets.length !== IPV4_OCTETS) return null;
  for (const octet of octets) {
    if (!/^\d{1,3}$/.test(octet)) return null;
    if (Number(octet) > 255) return null;
  }
  return `${octets
    .slice(0, IPV4_PREFIX_OCTETS)
    .map((o) => String(Number(o)))
    .join('.')}.0/24`;
}

function ipv6PrefixOrNull(ip: string): string | null {
  if (!ip.includes(':')) return null;

  // Expand at most one `::` into the zero groups it stands for. Written out rather than done
  // with a clever regex because a maintainer at 11pm has to be able to check it.
  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const head = halves[0] === undefined || halves[0] === '' ? [] : halves[0].split(':');
  const tail = halves[1] === undefined || halves[1] === '' ? [] : halves[1].split(':');
  // `::` must stand for AT LEAST one zero group. Without this, `1:2:3:4:5:6:7:8::9` would ask
  // `Array()` for a negative length and THROW — on the authorisation path, which must never
  // throw for a malformed input. It returns `null`, and the address is used verbatim instead.
  if (halves.length === 2 && head.length + tail.length >= IPV6_GROUPS) return null;
  const groups =
    halves.length === 1
      ? head
      : [...head, ...Array<string>(IPV6_GROUPS - head.length - tail.length).fill('0'), ...tail];

  if (groups.length !== IPV6_GROUPS) return null;
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
  }

  const prefix = groups
    .slice(0, IPV6_PREFIX_GROUPS)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':');
  return `${prefix}::/48`;
}

/**
 * The network an address belongs to, for the purpose of "have I seen this device before":
 * a **24-bit prefix for IPv4 and a 48-bit prefix for IPv6** (§2.1, written there as `/24` and
 * `/48`). Anything that is not an address we can parse — the
 * `unknown` sentinel this build records when no trusted forwarding header was present, a
 * hostname, an empty string — is returned unchanged, so two identical unknowns still match each
 * other and nothing else.
 *
 * A prefix rather than the exact address because a home router changes its last octet all day.
 * "New device" has to mean something Aarti would recognise as new.
 */
export function ipPrefixKey(ip: string): string {
  return ipv4PrefixOrNull(ip) ?? ipv6PrefixOrNull(ip) ?? ip;
}

export type DeviceFingerprint = {
  readonly ip: string;
  readonly userAgent: string;
};

/**
 * `AlertEvent(NEW_DEVICE_SIGNIN)`'s definition of "new", written deterministically so that it is
 * testable (§2.1): a device is NEW when **no** live session for this admin has BOTH the same
 * `userAgent` string AND the same IP prefix. Same browser from a new city ⇒ new. Same city from a
 * new browser ⇒ new. Same browser, same /24 ⇒ not new, even on a different address.
 */
export function isNewDevice(
  candidate: DeviceFingerprint,
  liveSessions: readonly DeviceFingerprint[],
): boolean {
  const candidatePrefix = ipPrefixKey(candidate.ip);
  return !liveSessions.some(
    (live) => live.userAgent === candidate.userAgent && ipPrefixKey(live.ip) === candidatePrefix,
  );
}

/**
 * `SEC-232` (SHOULD, `[ASSUMPTION]`), the exact rule §2.1 mandates: drift is **both** the IP and
 * the user-agent changing on a live session. One of the two changing is not drift and does
 * nothing — she switches wifi to 4G on a train, and locking her out for that is the worse bug.
 *
 * Note this compares the FULL address, not the prefix: a `NEW_DEVICE_SIGNIN` is about
 * recognising a device across a plausible network change, whereas drift is about noticing that
 * the thing on the other end of a live session is not the thing that started it.
 */
export function sessionHasDrifted(stored: DeviceFingerprint, incoming: DeviceFingerprint): boolean {
  return stored.ip !== incoming.ip && stored.userAgent !== incoming.userAgent;
}
