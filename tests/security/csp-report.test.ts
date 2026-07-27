import {
  MAX_BODY_BYTES,
  handleCspReport,
  isCheckoutScriptOriginViolation,
  type CspReportSink,
} from '../../apps/storefront/src/lib/csp-report';
import { describe, expect, it } from 'vitest';

/**
 * Phase 49A §6 — the CSP report endpoint's policy (`lib/csp-report.ts`), pure and injectable.
 *
 * An 8 KB+ body is refused; a malformed body is refused by Zod; a `/checkout/*` violation from an
 * unrecognised script origin raises a P1 (the M1 stand-in for the AlertEvent — see the flagged canon
 * gap in `lib/observability.ts`), while an ordinary violation is only reported.
 *
 * Phase 49B moved rate limiting out of this pure handler and onto the route via
 * `enforce('CSP_REPORT', …)` — so the old in-process per-IP cap and its tests are gone, and the
 * fail-closed behaviour is proved by `tests/rate-limit/fail-closed.test.ts` instead.
 */

function fakeSink(): CspReportSink & { reports: string[]; p1s: string[] } {
  const reports: string[] = [];
  const p1s: string[] = [];
  return {
    reports,
    p1s,
    report: (d) => reports.push(d),
    escalateP1: (d) => p1s.push(d),
  };
}

describe('the 8 KB cap (rule 12)', () => {
  it('given a body over 8 KB, then it is refused as TOO_LARGE and nothing is reported', () => {
    const sink = fakeSink();
    const rawBody = JSON.stringify({ 'csp-report': { 'blocked-uri': 'x'.repeat(MAX_BODY_BYTES) } });
    expect(rawBody.length).toBeGreaterThan(MAX_BODY_BYTES);
    expect(handleCspReport({ rawBody, sink })).toBe('TOO_LARGE');
    expect(sink.reports).toHaveLength(0);
    expect(sink.p1s).toHaveLength(0);
  });
});

describe('Zod rejects malformed reports', () => {
  it('given non-JSON, then MALFORMED', () => {
    expect(handleCspReport({ rawBody: 'not json', sink: fakeSink() })).toBe('MALFORMED');
  });
  it('given JSON of an unrecognised shape, then MALFORMED', () => {
    const rawBody = JSON.stringify({ hello: 'world' });
    expect(handleCspReport({ rawBody, sink: fakeSink() })).toBe('MALFORMED');
  });
});

describe('a /checkout/* violation from an unrecognised script origin raises a P1', () => {
  it('given the legacy csp-report shape, then escalateP1 fires and report does not', () => {
    const sink = fakeSink();
    const rawBody = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://www.example.com/checkout/payment',
        'effective-directive': 'script-src',
        'blocked-uri': 'https://evil-skimmer.example/collect.js',
      },
    });
    expect(handleCspReport({ rawBody, sink })).toBe('ACCEPTED');
    expect(sink.p1s).toHaveLength(1);
    expect(sink.p1s[0]).toContain('evil-skimmer.example');
    expect(sink.reports).toHaveLength(0);
  });

  it('given the Reporting-API batch shape on checkout, then escalateP1 fires', () => {
    const sink = fakeSink();
    const rawBody = JSON.stringify([
      {
        type: 'csp-violation',
        body: {
          documentURL: 'https://www.example.com/checkout',
          effectiveDirective: 'script-src-elem',
          blockedURL: 'https://cdn.evil.example/x.js',
        },
      },
    ]);
    expect(handleCspReport({ rawBody, sink })).toBe('ACCEPTED');
    expect(sink.p1s).toHaveLength(1);
  });
});

describe('ordinary violations are reported, never escalated', () => {
  it('given a non-checkout page violation, then report fires and escalateP1 does not', () => {
    const sink = fakeSink();
    const rawBody = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://www.example.com/products/a-quiet-vase',
        'effective-directive': 'script-src',
        'blocked-uri': 'https://someplace.example/x.js',
      },
    });
    expect(handleCspReport({ rawBody, sink })).toBe('ACCEPTED');
    expect(sink.reports).toHaveLength(1);
    expect(sink.p1s).toHaveLength(0);
  });

  it('given a checkout violation whose blocked-uri is inline (our own content), then no P1', () => {
    const report = {
      documentUrl: 'https://www.example.com/checkout/payment',
      effectiveDirective: 'script-src',
      blockedUrl: 'inline',
    };
    expect(isCheckoutScriptOriginViolation(report)).toBe(false);
  });

  it('given a checkout STYLE violation from an external origin, then no P1 (not a script)', () => {
    const report = {
      documentUrl: 'https://www.example.com/checkout/payment',
      effectiveDirective: 'style-src',
      blockedUrl: 'https://fonts.evil.example/x.css',
    };
    expect(isCheckoutScriptOriginViolation(report)).toBe(false);
  });
});

describe('our own Trusted-Types beacon is accepted and reported', () => {
  it('given a trusted-types beacon, then it is reported', () => {
    const sink = fakeSink();
    const rawBody = JSON.stringify({ 'trusted-types': { kind: 'createHTML', sample: '<script>x' } });
    expect(handleCspReport({ rawBody, sink })).toBe('ACCEPTED');
    expect(sink.reports).toHaveLength(1);
    expect(sink.reports[0]).toContain('trusted-types:createHTML');
  });
});
