import { isCheckoutPath } from '@repo/core/security';
import { z } from 'zod';

/**
 * The CSP / Trusted-Types report boundary (phase 49A §2.4). PURE and framework-free so the route is
 * a thin transport and the policy is unit-tested here (`tests/security/csp-report.test.ts`).
 *
 * Two things happen at this boundary, in order:
 *   1. the body is capped at 8 KB and Zod-parsed (rule 12) — a browser can be made to POST anything;
 *   2. every recognised violation is forwarded to the collector (Sentry, when wired), and a
 *      `/checkout/*` violation from an UNRECOGNISED script origin is escalated P1 (PRD §19.6.3).
 *
 * Rate limiting is NOT here any more: phase 49B replaced 49A's small in-process per-IP-per-minute
 * cap with the real shared limiter, `enforce('CSP_REPORT', …)`, called by the route BEFORE this
 * pure handler runs. `'CSP_REPORT'` carries 49A's 60 / min / IP figure in `WRITE_LIMITS`.
 */

/** §2.4: bodies over 8 KB are refused unread-ish (we read, measure, then drop). */
export const MAX_BODY_BYTES = 8 * 1024;

/** A violation, normalised across the two CSP wire formats and our own Trusted-Types beacon. */
export type NormalisedReport = {
  readonly documentUrl: string;
  readonly blockedUrl: string;
  readonly effectiveDirective: string;
};

/** The side-effect seam, injected so the spec can assert exactly what was reported and escalated. */
export type CspReportSink = {
  report(detail: string): void;
  escalateP1(detail: string): void;
};

export type CspReportOutcome = 'ACCEPTED' | 'TOO_LARGE' | 'MALFORMED';

// --- the wire formats -------------------------------------------------------------------------

/** Legacy `report-uri` shape: `{ "csp-report": { "document-uri", "blocked-uri", … } }`. */
const LegacyCspReport = z.object({
  'csp-report': z
    .object({
      'document-uri': z.string().optional(),
      'blocked-uri': z.string().optional(),
      'violated-directive': z.string().optional(),
      'effective-directive': z.string().optional(),
    })
    .loose(),
});

/** Reporting-API `report-to` batch: `[{ "type": "csp-violation", "body": { "documentURL", … } }]`. */
const ReportingApiBatch = z
  .array(
    z.object({
      type: z.string().optional(),
      body: z
        .object({
          documentURL: z.string().optional(),
          blockedURL: z.string().optional(),
          effectiveDirective: z.string().optional(),
          violatedDirective: z.string().optional(),
        })
        .loose(),
    }),
  )
  .min(1);

/** Our own Trusted-Types refusal beacon (see `ui/security/trusted-types-bootstrap`). */
const TrustedTypesBeacon = z.object({
  'trusted-types': z
    .object({ kind: z.string(), sample: z.string().optional() })
    .loose(),
});

const CspReportBody = z.union([LegacyCspReport, ReportingApiBatch, TrustedTypesBeacon]);

/** Parse and normalise, or `null` if the body is not a shape we recognise. */
export function normaliseReports(parsed: unknown): NormalisedReport[] | null {
  const result = CspReportBody.safeParse(parsed);
  if (!result.success) return null;
  const data = result.data;

  if (Array.isArray(data)) {
    return data.map((entry) => ({
      documentUrl: entry.body.documentURL ?? '',
      blockedUrl: entry.body.blockedURL ?? '',
      effectiveDirective: entry.body.effectiveDirective ?? entry.body.violatedDirective ?? '',
    }));
  }
  if ('trusted-types' in data) {
    const tt = data['trusted-types'];
    return [{ documentUrl: '', blockedUrl: tt.sample ?? '', effectiveDirective: `trusted-types:${tt.kind}` }];
  }
  const legacy = data['csp-report'];
  return [
    {
      documentUrl: legacy['document-uri'] ?? '',
      blockedUrl: legacy['blocked-uri'] ?? '',
      effectiveDirective: legacy['effective-directive'] ?? legacy['violated-directive'] ?? '',
    },
  ];
}

/**
 * P1 (PRD §19.6.3): a `/checkout/*` document, a SCRIPT directive, and a blocked URL that is a real
 * external origin (`http(s)://…`) — i.e. a script origin our nonce-only checkout policy does not
 * recognise. `'inline'`, `'eval'`, `'self'` and the like are refusals of our own content, not a
 * third party, so they are reported but never rung through as P1.
 */
export function isCheckoutScriptOriginViolation(report: NormalisedReport): boolean {
  let path = '';
  try {
    path = new URL(report.documentUrl).pathname;
  } catch {
    path = report.documentUrl.startsWith('/') ? report.documentUrl : '';
  }
  if (!isCheckoutPath(path)) return false;
  if (!/script/i.test(report.effectiveDirective)) return false;
  return /^https?:\/\//i.test(report.blockedUrl.trim());
}

function detailOf(report: NormalisedReport): string {
  return `directive=${report.effectiveDirective || '?'} document=${report.documentUrl || '?'} blocked=${report.blockedUrl || '?'}`;
}

// --- the handler ------------------------------------------------------------------------------

/**
 * The whole policy, pure. The route rate-limits with `enforce('CSP_REPORT', …)` FIRST, then reads
 * the raw body and calls this; the spec injects a fake sink. Over 8 KB ⇒ `TOO_LARGE`; unparseable
 * ⇒ `MALFORMED`; otherwise every report is forwarded and the checkout ones escalated, and the
 * outcome is `ACCEPTED`. Rate limiting is no longer this function's concern (phase 49B).
 */
export function handleCspReport(input: {
  rawBody: string;
  sink: CspReportSink;
}): CspReportOutcome {
  if (byteLength(input.rawBody) > MAX_BODY_BYTES) return 'TOO_LARGE';

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody);
  } catch {
    return 'MALFORMED';
  }

  const reports = normaliseReports(parsed);
  if (reports === null) return 'MALFORMED';

  for (const report of reports) {
    const detail = detailOf(report);
    if (isCheckoutScriptOriginViolation(report)) input.sink.escalateP1(detail);
    else input.sink.report(detail);
  }
  return 'ACCEPTED';
}

/** UTF-8 byte length without pulling in `Buffer` (edge-safe). */
function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
