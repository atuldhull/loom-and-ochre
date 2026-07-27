import { RateLimitExceededError, RateLimiterUnavailableError } from '@repo/core';

import { clientIpFrom, UNKNOWN_IP } from '../../../actions/_request-context';
import { env } from '../../../env';
import { handleCspReport, type CspReportSink } from '../../../lib/csp-report';
import { enforce } from '../../../lib/rate-limit';
import { RATE_LIMITED_MESSAGE } from '../../../lib/rate-limit-message';
import { reportCheckoutCspViolationP1, reportCspViolation } from '../../../lib/observability';

/**
 * POST /api/csp-report (phase 49A §2.4; rate limiting rehomed by phase 49B §2.2) — the CSP /
 * Trusted-Types report collector the `Content-Security-Policy` `report-to` group and the
 * `Reporting-Endpoints` header point at.
 *
 * The POLICY is pure and lives in `lib/csp-report.ts` (8 KB cap, Zod parse, P1 escalation). This
 * route is the thin transport: rate-limit → read the raw body → hand it to the policy with the real
 * observability sink → map the outcome to a status. Reports are fire-and-forget (the browser ignores
 * the status) but honest codes make the endpoint debuggable.
 *
 * RATE LIMITING is now the shared, fail-closed limiter — `enforce('CSP_REPORT', …)` (49A's small
 * in-process cap is gone). `CSP_REPORT` carries 49A's 60 / min / IP figure in `WRITE_LIMITS`. A
 * breach is a 429 with `Retry-After` and the verbatim line; both counter tiers down DENIES the
 * report (a write fails closed — §19.11), which for this fire-and-forget endpoint is a 503.
 */
export const runtime = 'nodejs';

const sink: CspReportSink = {
  report: reportCspViolation,
  escalateP1: reportCheckoutCspViolationP1,
};

/**
 * The reporting IP, through the SAME deployment contract (`TRUSTED_PROXY`) the enquiry and webhook
 * limiters use (phase 14f AC 5) — the shared, topology-aware resolver phase 49A deferred to here.
 * Where no trusted proxy vouched for an address every reporter shares one bucket; harmless at
 * 60/min for a fire-and-forget beacon, and correct for local `next start`, which has no proxy.
 */
function reportingIp(request: Request): string {
  return clientIpFrom((name) => request.headers.get(name), env.TRUSTED_PROXY) ?? UNKNOWN_IP;
}

export async function POST(request: Request): Promise<Response> {
  // Rate-limit FIRST, before reading the body: a flood must be shed cheaply, and a browser can be
  // made to POST anything (rule 12). Fails closed — both tiers down refuses the report.
  try {
    await enforce('CSP_REPORT', { IP: reportingIp(request) });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return new Response(RATE_LIMITED_MESSAGE, {
        status: 429,
        headers: {
          'Retry-After': String(error.retryAfterSeconds),
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }
    // Both Redis and Postgres are unreachable. A write fails closed: refuse, do not accept.
    if (error instanceof RateLimiterUnavailableError) return new Response(null, { status: 503 });
    throw error;
  }

  const rawBody = await request.text();
  const outcome = handleCspReport({ rawBody, sink });

  switch (outcome) {
    case 'ACCEPTED':
      // 204: received, nothing to say. The browser discards the body anyway.
      return new Response(null, { status: 204 });
    case 'TOO_LARGE':
      return new Response(null, { status: 413 });
    case 'MALFORMED':
      return new Response(null, { status: 400 });
  }
}
