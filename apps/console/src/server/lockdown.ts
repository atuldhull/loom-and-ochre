import 'server-only';

import { readLockdown, UNLOCKED, type LockdownState } from '@repo/db/repositories/admin-lockdown';

import { consoleDatabase } from './database';

/**
 * apps/console/src/server/lockdown — the KILL SWITCH's read side and its exported copy (phase 33f;
 * `SEC-242`/`SEC-244`, X-24-01).
 *
 * **The write kernel reads the lockdown through here, and it FAILS OPEN.** The lockdown lives in
 * Postgres (the system of record); this returns `UNLOCKED` on any read error rather than deny. A
 * fail-CLOSED lockdown check would turn one database hiccup into a total outage of the shop — the
 * exact thing `SEC-242` promises never to cause, and the OPPOSITE of 33b's intent-token nonce
 * (refusing one price change is safe; refusing every write in the system is not). There is no Redis
 * on this path at all: `lockStudio` writes Postgres and revokes Postgres sessions, so "Redis down →
 * locking still works" (AC 5) holds by construction. A ≤5 s Upstash cache is an AVAILABLE
 * optimisation (the read is one indexed PK lookup) and is deliberately DEFERRED — it must never be
 * allowed to make the read fail closed, so it is left out until it can be added with that guarantee.
 *
 * The banner is phase 34's (`ui/console/console-banners.tsx`); this exports the STATE and the COPY
 * it renders (§2.5), so the server owns the words and the surface only lays them out.
 */

export type { LockdownState };
export { UNLOCKED };

/** `SEC-244` — the cool-down after a release: nothing admin-mode may change for five minutes. */
export const LOCKDOWN_COOLDOWN_MS = 5 * 60_000;

/**
 * TEST SEAM ONLY (the same shape `price.ts` uses for the intent-token service). Production leaves it
 * `undefined`, so `readLockdownState` reads Postgres. A spec sets an in-memory state to exercise the
 * kernel's lockdown branch WITHOUT touching the GLOBAL `Setting` row — which the parallel `actions`
 * project shares, so a DB write here would contaminate every other file. Pass `null` to restore the
 * real Postgres read.
 */
let lockdownOverride: LockdownState | undefined;

export function __setLockdownStateForTests(state: LockdownState | null): void {
  lockdownOverride = state === null ? undefined : state;
}

/**
 * The kernel's `readLockdown` dep default. Returns the in-memory test override when one is set;
 * otherwise the Postgres row — and **never throws**: any read failure resolves to `UNLOCKED`, so a
 * lockdown-read hiccup can never be the thing that denies a write (fail-OPEN, `SEC-242`).
 */
export async function readLockdownState(): Promise<LockdownState> {
  if (lockdownOverride !== undefined) return lockdownOverride;
  try {
    return await readLockdown(consoleDatabase.db);
  } catch {
    // FAIL OPEN. The system of record is unreachable for this one read; refusing every admin write
    // because of it is the outage SEC-242 forbids. A locked studio whose row cannot be read is
    // indistinguishable from an unlocked one here — and the mutation that follows would hit the same
    // unreachable Postgres and fail on its own terms, so nothing is wrongly written.
    return UNLOCKED;
  }
}

/**
 * The cool-down deadline (`unlockedAt + 5 min`) if it is still in the future at `now`, else `null`.
 * Only meaningful when the studio is UNLOCKED — while locked, `STUDIO_LOCKED` refuses first.
 */
export function cooldownUntil(state: LockdownState, now: Date): Date | null {
  if (state.unlockedAt === null) return null;
  const unlockedMs = Date.parse(state.unlockedAt);
  if (Number.isNaN(unlockedMs)) return null;
  const untilMs = unlockedMs + LOCKDOWN_COOLDOWN_MS;
  return now.getTime() < untilMs ? new Date(untilMs) : null;
}

// ── The exported copy (§2.5). Phase 34 renders it; the server owns the words. ────────────────────

/** The kernel's refusal message while locked. The banner (below) is richer; this is the API result. */
export const STUDIO_LOCKED_MESSAGE =
  'The studio is locked. Nothing can be changed until you unlock it — your shop is still open to customers.';

/** The kernel's refusal message during the post-release cool-down. */
export function studioCooldownMessage(): string {
  return 'The studio was just unlocked, so changes are paused for a few minutes. Nothing can be changed until then.';
}

/**
 * The locked-state banner copy (§2.5). `lockedAtLabel` is a pre-formatted local time ("21:14"), or
 * `null` when unknown — the SERVER does not guess a timezone (the surface formats the ISO instant).
 */
export function lockedBannerCopy(lockedAtLabel: string | null): string {
  const when = lockedAtLabel === null ? '' : ` You locked it at ${lockedAtLabel} from your phone.`;
  return `The studio is locked.${when} Nothing can be changed until you unlock it.`;
}

/** The alert's reassurance line (§2.5) — it freezes the studio, it does not close the shop. */
export const LOCKDOWN_ALERT_REASSURANCE =
  'It does not close your shop — customers can still buy. It just stops anyone changing anything, including you.';
