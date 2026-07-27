/**
 * The health report for an origin.
 *
 * This is domain code, so it is pure (canon §8): it reads no clock, no env, no I/O.
 * The caller supplies both impure inputs — the build sha and the instant.
 */

export type HealthStatus = 'ok';

export type HealthReport = {
  readonly status: HealthStatus;
  readonly service: string;
  readonly buildSha: string;
  /** ISO-8601, UTC. */
  readonly checkedAt: string;
};

export type HealthReportInput = {
  service: string;
  buildSha: string;
  checkedAt: Date;
};

/** A build sha we were not given. Reported honestly rather than left blank. */
const UNKNOWN_BUILD_SHA = 'unknown';

export function healthReport(input: HealthReportInput): HealthReport {
  const service = input.service.trim();
  if (service.length === 0) {
    throw new Error('healthReport: service must not be empty.');
  }

  const trimmedBuildSha = input.buildSha.trim();
  const buildSha = trimmedBuildSha.length === 0 ? UNKNOWN_BUILD_SHA : trimmedBuildSha;

  // An invalid Date would otherwise throw a bare RangeError from .toISOString() at the
  // edge of the system, far from the caller who passed the bad value.
  if (Number.isNaN(input.checkedAt.getTime())) {
    throw new Error('healthReport: checkedAt must be a valid Date.');
  }

  return {
    status: 'ok',
    service,
    buildSha,
    checkedAt: input.checkedAt.toISOString(),
  };
}
