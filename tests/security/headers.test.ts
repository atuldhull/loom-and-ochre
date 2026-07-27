import { buildSecurityHeaders, type CspHosts } from '@repo/core/security';
import { describe, expect, it } from 'vitest';

import { proxy as consoleProxy } from '../../apps/console/src/proxy';
import { NextRequest } from 'next/server';
import { adminSecurityHeaders } from '../../apps/console/src/server/security-headers';

/**
 * Phase 49A §6 / AC 6 — the §19.8.3 header table as a CHECKED-IN expectation table of
 * `(origin, path, header) → exact value`, plus a fresh nonce per response.
 *
 * The CONDITIONAL rows are encoded explicitly, never asserted as one value everywhere: `X-Robots-
 * Tag` only where §19.8.3 lists it, `Cache-Control: private, no-store` on cart/checkout/account/
 * order-status/admin, `CORP: cross-origin` on public media only. "Every header on both origins with
 * the exact value" is impossible for those rows — a test that claimed it asserted the wrong thing.
 *
 * Admin rows go through the console's own `adminSecurityHeaders` (which adds the ceremony-path
 * `no-referrer`, `SEC-265`); public rows go through the core builder directly with the M1 hosts
 * (PostHog + Sentry unconfigured), which is the shape that actually ships.
 */

const PUBLIC_HOSTS: CspHosts = {
  posthog: null,
  sentryIngest: null,
  cloudinaryDelivery: 'https://res.cloudinary.com',
  cloudinaryUpload: null,
};
const NONCE = 'dGVzdC1ub25jZS1oZWFkZXJz';

function publicHeaders(path: string): Record<string, string> {
  return buildSecurityHeaders({
    origin: 'PUBLIC',
    nonce: NONCE,
    path,
    activeGateway: null,
    hosts: PUBLIC_HOSTS,
    reportOnly: false,
  });
}

const CONSTANT_ROWS: Record<string, string> = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'credentialless',
  'permissions-policy':
    'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), usb=(), payment=(), interest-cohort=()',
  'reporting-endpoints': 'csp="/api/csp-report"',
};

describe('the §19.8.3 constant rows are present with exact values on both origins', () => {
  const cases = [
    { label: 'public /', headers: publicHeaders('/') },
    { label: 'public /checkout/payment', headers: publicHeaders('/checkout/payment') },
    { label: 'admin /', headers: adminSecurityHeaders({ pathname: '/', nonce: NONCE }) },
    { label: 'admin /signin', headers: adminSecurityHeaders({ pathname: '/signin', nonce: NONCE }) },
    { label: 'admin 404', headers: adminSecurityHeaders({ pathname: '/does-not-exist', nonce: null }) },
  ];
  for (const { label, headers } of cases) {
    for (const [name, value] of Object.entries(CONSTANT_ROWS)) {
      it(`given ${label}, then ${name} is exactly its §19.8.3 value`, () => {
        expect(headers[name]).toBe(value);
      });
    }
    it(`given ${label}, then there is no X-Powered-By and no Access-Control-Allow-Origin`, () => {
      expect(headers).not.toHaveProperty('x-powered-by');
      expect(headers).not.toHaveProperty('access-control-allow-origin');
    });
  }
});

describe('the CONDITIONAL rows — X-Robots-Tag, Cache-Control, CORP', () => {
  it('given public /, then neither X-Robots-Tag nor Cache-Control is set, and CORP is same-origin', () => {
    const headers = publicHeaders('/');
    expect(headers).not.toHaveProperty('x-robots-tag');
    expect(headers).not.toHaveProperty('cache-control');
    expect(headers['cross-origin-resource-policy']).toBe('same-origin');
  });

  it.each(['/cart', '/checkout/payment', '/account', '/orders/tok_abc123'])(
    'given public %s, then noindex + no-store are set',
    (path) => {
      const headers = publicHeaders(path);
      expect(headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(headers['cache-control']).toBe('private, no-store');
    },
  );

  it('given a public media response, then CORP is cross-origin', () => {
    expect(publicHeaders('/fonts/inter.woff2')['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it.each(['/', '/signin', '/does-not-exist'])(
    'given admin %s, then noindex + no-store are always set',
    (path) => {
      const headers = adminSecurityHeaders({ pathname: path, nonce: path === '/does-not-exist' ? null : NONCE });
      expect(headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(headers['cache-control']).toBe('private, no-store');
    },
  );
});

describe('Referrer-Policy — §19.8.3 default, and the console ceremony override (SEC-265)', () => {
  it('given public /, then Referrer-Policy is strict-origin-when-cross-origin', () => {
    expect(publicHeaders('/')['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });
  it('given admin /signin, then Referrer-Policy is no-referrer', () => {
    expect(adminSecurityHeaders({ pathname: '/signin', nonce: NONCE })['referrer-policy']).toBe('no-referrer');
  });
  it('given admin / (the shell), then Referrer-Policy is strict-origin-when-cross-origin', () => {
    expect(adminSecurityHeaders({ pathname: '/', nonce: NONCE })['referrer-policy']).toBe(
      'strict-origin-when-cross-origin',
    );
  });
});

describe('the CSP directive body per origin/path (the exfiltration cap that matters)', () => {
  it('given public /, then script-src carries the nonce and connect-src is self only in M1', () => {
    const csp = publicHeaders('/')['content-security-policy'] ?? '';
    expect(csp).toContain(`script-src 'nonce-${NONCE}' 'strict-dynamic' https: 'unsafe-inline'`);
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain('posthog');
  });

  it('given public /checkout/payment, then script-src is nonce-only and connect-src carries no analytics', () => {
    const csp = publicHeaders('/checkout/payment')['content-security-policy'] ?? '';
    const scriptSrc = csp.split(';').map((p) => p.trim()).find((p) => p.startsWith('script-src')) ?? '';
    expect(scriptSrc).toBe(`script-src 'nonce-${NONCE}' 'strict-dynamic'`);
    expect(scriptSrc).not.toContain('https:');
    const connectSrc = csp.split(';').map((p) => p.trim()).find((p) => p.startsWith('connect-src')) ?? '';
    expect(connectSrc).toBe("connect-src 'self'");
    expect(csp).toContain("frame-src 'none'");
  });

  it('given admin /, then script-src is nonce-only and connect-src is self + the signed-upload host', () => {
    const csp = adminSecurityHeaders({ pathname: '/', nonce: NONCE })['content-security-policy'] ?? '';
    expect(csp).toContain(`script-src 'nonce-${NONCE}' 'strict-dynamic'`);
    expect(csp).toContain("connect-src 'self' https://api.cloudinary.com");
  });
});

describe('a fresh nonce per response (SEC-262)', () => {
  function requestFor(path: string): NextRequest {
    return new NextRequest(`http://localhost:3001${path}`);
  }
  it('given two console responses on /signin, then each CSP carries a different nonce', () => {
    const first = consoleProxy(requestFor('/signin')).headers.get('content-security-policy') ?? '';
    const second = consoleProxy(requestFor('/signin')).headers.get('content-security-policy') ?? '';
    expect(first).toMatch(/script-src 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(first).not.toBe(second);
  });
});
