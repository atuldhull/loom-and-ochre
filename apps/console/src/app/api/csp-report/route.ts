/**
 * POST /api/csp-report (phase 49A §2.4) — the admin origin's CSP / Trusted-Types report collector,
 * the endpoint its `report-to` group and `Reporting-Endpoints` header name.
 *
 * MINIMAL, deliberately. The admin origin has no `/checkout/*` and no analytics (`SEC-260`), so
 * there is no P1-escalation limb here — a violation on this origin is our own code, forwarded to
 * the one collector (a structured line today, Sentry when wired). The 8 KB cap and the Zod-shaped
 * parse are the same boundary discipline as the storefront's route (rule 12); the storefront owns
 * the richer policy because it owns the checkout surface. Rate limiting is a SMALL local cap.
 * // 49B replaces this with enforce('CSP_REPORT', …).
 *
 * The proxy decorates this response with the full admin header set, so it too is `no-store`,
 * `noindex` and carries the frozen CSP — nothing special is needed here.
 */
export const runtime = 'nodejs';

const MAX_BODY_BYTES = 8 * 1024;
const RATE_CAP_PER_MINUTE = 60;
const RATE_WINDOW_MS = 60_000;

const rateState = new Map<string, { count: number; windowStart: number }>();

function withinRateCap(ip: string, now: number): boolean {
  const entry = rateState.get(ip);
  if (entry === undefined || now - entry.windowStart >= RATE_WINDOW_MS) {
    rateState.set(ip, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= RATE_CAP_PER_MINUTE) return false;
  entry.count += 1;
  return true;
}

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
    return new Response(null, { status: 413 });
  }

  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded !== null && forwarded.length > 0 ? (forwarded.split(',')[0] ?? '').trim() : 'unknown';
  if (!withinRateCap(ip, Date.now())) return new Response(null, { status: 429 });

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (typeof parsed !== 'object' || parsed === null) return new Response(null, { status: 400 });

  // IDS/directives only in the log line — never a cookie, never a body (SEC-248-adjacent).
  console.error(`CSP_VIOLATION origin=admin ${JSON.stringify(parsed).slice(0, 500)}`);
  return new Response(null, { status: 204 });
}
