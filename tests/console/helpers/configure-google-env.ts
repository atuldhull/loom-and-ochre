/**
 * THE ONE PLACE A PHASE-30E SPEC CONFIGURES THE CONSOLE'S ENVIRONMENT.
 *
 * `apps/console/src/env.ts` parses `process.env` ONCE, at import, and refuses to boot on a bad
 * value. A spec that wants to exercise the door with a configured Google client and a known
 * allowlist therefore has exactly one chance to speak, and it is before that module is imported.
 * This file is that chance: it is a SIDE-EFFECTING module with no imports of its own, and every
 * 30e spec lists it as its **first** import so it runs first.
 *
 * It is on the ESLint `ENV_READERS` allow-list for that reason and no other. Nothing else under
 * `tests/` reads `process.env`, and nothing else should: the guard exists because a call site
 * that reads the raw environment is a call site that has left the one parse behind. If this
 * import ever stops being first, the specs fail loudly rather than quietly testing an
 * unconfigured door — each one asserts `env.GOOGLE_CLIENT_ID` before it asserts anything else.
 *
 * dotenv never overwrites a variable that is already set, so the repository `.env` cannot fight
 * with the values below.
 */

/** The `aud` of every ID token the stub issues. Mirrored in `google-oidc-fixtures.ts`. */
export const CONFIGURED_CLIENT_ID = 'phase-30e-test-client-id.apps.googleusercontent.com';
export const CONFIGURED_CLIENT_SECRET = 'phase-30e-test-client-secret';

/** Gate 1 of D5: on the list. Gate 2 — an active `AdminUser` row — is a fixture, per case. */
export const ALLOWLISTED_ACTIVE_SUB = '30e-allowlisted-active-000000000001';
export const ALLOWLISTED_NO_ROW_SUB = '30e-allowlisted-no-row-000000000002';
export const ALLOWLISTED_INACTIVE_SUB = '30e-allowlisted-inactive-00000000003';
/** Its own subject, so the ledger-failure spec can run in parallel with the main callback spec. */
export const ALLOWLISTED_AUDIT_FAILURE_SUB = '30e-allowlisted-audit-fails-000000004';

/**
 * `SEC-204`'s timing spec takes 50 samples of each denial case. `START_PER_SUB` is 10 an hour,
 * so a spec that reused one `sub` would stop measuring the case it came to measure after the
 * tenth sample — every sample needs its own subject id, and the allowlisted cases need theirs on
 * the list.
 */
export const TIMING_SAMPLE_COUNT = 50;

export function timingNoRowSub(index: number): string {
  return `30e-timing-no-row-${String(index)}`;
}

export function timingInactiveSub(index: number): string {
  return `30e-timing-inactive-${String(index)}`;
}

const timingSubs: string[] = [];
for (let index = 0; index < TIMING_SAMPLE_COUNT; index += 1) {
  timingSubs.push(timingNoRowSub(index), timingInactiveSub(index));
}

process.env['GOOGLE_CLIENT_ID'] = CONFIGURED_CLIENT_ID;
process.env['GOOGLE_CLIENT_SECRET'] = CONFIGURED_CLIENT_SECRET;
process.env['ADMIN_GOOGLE_SUBJECT_ALLOWLIST'] = [
  ALLOWLISTED_ACTIVE_SUB,
  ALLOWLISTED_NO_ROW_SUB,
  ALLOWLISTED_INACTIVE_SUB,
  ALLOWLISTED_AUDIT_FAILURE_SUB,
  ...timingSubs,
].join(',');
