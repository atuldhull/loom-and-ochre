import {
  buildCsp,
  buildSecurityHeaders,
  type CspContext,
  type CspHosts,
  type GatewayCspContribution,
} from '@repo/core/security';
import { describe, expect, it } from 'vitest';

/**
 * Phase 49A §6 — `buildCsp` per origin and per path.
 *
 * Pure, node-only: `buildCsp` takes a nonce as an INPUT, so nothing here mints one or touches a
 * clock. The live-wire proof (a fresh nonce per response, the page not blank) is the render step and
 * `tests/security/headers.test.ts`; this file proves the POLICY.
 */

// Fully-configured hosts (an M2-shaped deployment), and the M1 reality (PostHog + Sentry absent).
const CONFIGURED: CspHosts = {
  posthog: 'https://eu.i.posthog.com',
  sentryIngest: 'https://o0.ingest.sentry.io',
  cloudinaryDelivery: 'https://res.cloudinary.com',
  cloudinaryUpload: 'https://api.cloudinary.com',
};
const M1: CspHosts = {
  posthog: null,
  sentryIngest: null,
  cloudinaryDelivery: 'https://res.cloudinary.com',
  cloudinaryUpload: 'https://api.cloudinary.com',
};

const NONCE = 'dGVzdC1ub25jZS0xMjM0';

function ctx(overrides: Partial<CspContext>): CspContext {
  return {
    origin: 'PUBLIC',
    nonce: NONCE,
    path: '/',
    activeGateway: null,
    hosts: CONFIGURED,
    reportOnly: false,
    ...overrides,
  };
}

/** Pull one directive's value out of a serialised policy, e.g. `directiveOf(csp, 'connect-src')`. */
function directiveOf(csp: string, name: string): string | undefined {
  return csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === name || part.startsWith(`${name} `));
}

describe('buildCsp — invariants that hold on EVERY origin and path', () => {
  const everyContext: CspContext[] = [
    ctx({ origin: 'PUBLIC', path: '/' }),
    ctx({ origin: 'PUBLIC', path: '/checkout/payment' }),
    ctx({ origin: 'PUBLIC', path: '/account' }),
    ctx({ origin: 'ADMIN', path: '/signin' }),
    ctx({ origin: 'ADMIN', path: '/', nonce: null }),
    ctx({ origin: 'PUBLIC', path: '/', hosts: M1 }),
  ];

  it.each(everyContext)('given %o, then the anchor directives are always present', (context) => {
    const csp = buildCsp(context);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it.each(everyContext)('given %o, then there is NEVER unsafe-eval', (context) => {
    expect(buildCsp(context)).not.toContain('unsafe-eval');
  });
});

describe('buildCsp — the public origin, non-checkout', () => {
  const csp = buildCsp(ctx({ origin: 'PUBLIC', path: '/' }));

  it('given a nonce, then script-src is nonce + strict-dynamic + the old-browser fallback', () => {
    expect(directiveOf(csp, 'script-src')).toBe(
      `script-src 'nonce-${NONCE}' 'strict-dynamic' https: 'unsafe-inline'`,
    );
  });

  it('given configured analytics, then connect-src allows PostHog and Sentry', () => {
    expect(directiveOf(csp, 'connect-src')).toBe(
      "connect-src 'self' https://eu.i.posthog.com https://o0.ingest.sentry.io",
    );
  });

  it('then Cloudinary delivery is in img-src and media-src', () => {
    expect(directiveOf(csp, 'img-src')).toBe("img-src 'self' data: https://res.cloudinary.com");
    expect(directiveOf(csp, 'media-src')).toBe("media-src 'self' https://res.cloudinary.com");
  });

  it('then Trusted Types is enforcing and only the policies we create are named', () => {
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(csp).toContain('trusted-types default nextjs');
    expect(csp).toContain('report-to csp');
  });
});

describe('buildCsp — /checkout/* narrowing (AMENDMENT-01, §1.3)', () => {
  const csp = buildCsp(ctx({ origin: 'PUBLIC', path: '/checkout/payment', hosts: CONFIGURED }));

  it('then connect-src is self + Sentry only — NO PostHog, no analytics', () => {
    const connect = directiveOf(csp, 'connect-src') ?? '';
    expect(connect).toBe("connect-src 'self' https://o0.ingest.sentry.io");
    expect(connect).not.toContain('posthog');
  });

  it('then script-src carries our nonce and NO third-party/gateway host and no https: fallback', () => {
    const script = directiveOf(csp, 'script-src') ?? '';
    expect(script).toBe(`script-src 'nonce-${NONCE}' 'strict-dynamic'`);
    expect(script).not.toContain('https:');
    expect(script).not.toContain('razorpay');
    expect(script).not.toContain('stripe');
  });

  it('then frame-src is none (hosted checkout is a redirect, not an iframe)', () => {
    expect(directiveOf(csp, 'frame-src')).toBe("frame-src 'none'");
  });

  it('given an active gateway, then form-action includes its hosted origin and nothing loads it', () => {
    const gateway: GatewayCspContribution = { formAction: ['https://checkout.example-gateway.com'] };
    const withGateway = buildCsp(
      ctx({ origin: 'PUBLIC', path: '/checkout/payment', activeGateway: gateway }),
    );
    expect(directiveOf(withGateway, 'form-action')).toBe(
      "form-action 'self' https://checkout.example-gateway.com",
    );
    // The gateway contributes to form-action ONLY — never script-src, frame-src or connect-src.
    expect(directiveOf(withGateway, 'script-src') ?? '').not.toContain('example-gateway');
    expect(directiveOf(withGateway, 'frame-src')).toBe("frame-src 'none'");
    expect(directiveOf(withGateway, 'connect-src') ?? '').not.toContain('example-gateway');
  });
});

describe('buildCsp — the admin origin (SEC-260)', () => {
  const csp = buildCsp(ctx({ origin: 'ADMIN', path: '/signin', hosts: CONFIGURED }));

  it('then script-src is nonce + strict-dynamic with ZERO third-party host and no fallback', () => {
    expect(directiveOf(csp, 'script-src')).toBe(`script-src 'nonce-${NONCE}' 'strict-dynamic'`);
  });

  it('then connect-src is self + Cloudinary upload + Sentry, and nothing else', () => {
    expect(directiveOf(csp, 'connect-src')).toBe(
      "connect-src 'self' https://api.cloudinary.com https://o0.ingest.sentry.io",
    );
  });

  it('then no PostHog host appears anywhere, and img-src carries no Cloudinary delivery host', () => {
    expect(csp).not.toContain('posthog');
    expect(directiveOf(csp, 'img-src')).toBe("img-src 'self' data:");
  });

  it('then NO directive other than connect-src names an external host', () => {
    const external = csp
      .split(';')
      .map((part) => part.trim())
      .filter((part) => /https?:\/\//.test(part));
    expect(external).toStrictEqual([
      "connect-src 'self' https://api.cloudinary.com https://o0.ingest.sentry.io",
    ]);
  });
});

describe('buildCsp — the frozen, nonce-free policy (nonce: null, §1.2 / SEC-213)', () => {
  const csp = buildCsp(ctx({ origin: 'ADMIN', path: '/', nonce: null }));

  it('then script-src is none and there is NO nonce token anywhere in the string', () => {
    expect(directiveOf(csp, 'script-src')).toBe("script-src 'none'");
    expect(csp).not.toContain('nonce-');
  });

  it('then two builds of the same frozen context are byte-identical', () => {
    expect(buildCsp(ctx({ origin: 'ADMIN', path: '/', nonce: null }))).toBe(csp);
  });
});

describe('buildCsp — composes cleanly with null hosts (M1 reality)', () => {
  it('given PostHog and Sentry absent, then public connect-src collapses to self', () => {
    const csp = buildCsp(ctx({ origin: 'PUBLIC', path: '/', hosts: M1 }));
    expect(directiveOf(csp, 'connect-src')).toBe("connect-src 'self'");
  });

  it('given Cloudinary upload absent, then admin connect-src collapses to self', () => {
    const csp = buildCsp(
      ctx({ origin: 'ADMIN', path: '/signin', hosts: { ...M1, cloudinaryUpload: null } }),
    );
    expect(directiveOf(csp, 'connect-src')).toBe("connect-src 'self'");
  });
});

describe('buildCsp — the report-only policy is tighter', () => {
  it('given the public origin, then the report-only script-src drops the old-browser fallback', () => {
    const enforcing = buildCsp(ctx({ origin: 'PUBLIC', path: '/', reportOnly: false }));
    const reportOnly = buildCsp(ctx({ origin: 'PUBLIC', path: '/', reportOnly: true }));
    expect(directiveOf(enforcing, 'script-src')).toContain('https:');
    expect(directiveOf(reportOnly, 'script-src')).toBe(`script-src 'nonce-${NONCE}' 'strict-dynamic'`);
  });
});

describe('buildSecurityHeaders — the §19.8.3 table, conditional rows encoded', () => {
  it('given a plain public path, then no X-Robots-Tag and no Cache-Control are set', () => {
    const headers = buildSecurityHeaders(ctx({ origin: 'PUBLIC', path: '/' }));
    expect(headers).not.toHaveProperty('x-robots-tag');
    expect(headers).not.toHaveProperty('cache-control');
    expect(headers['cross-origin-resource-policy']).toBe('same-origin');
  });

  it('given a public checkout path, then noindex + no-store are set', () => {
    const headers = buildSecurityHeaders(ctx({ origin: 'PUBLIC', path: '/checkout/payment' }));
    expect(headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(headers['cache-control']).toBe('private, no-store');
  });

  it('given any admin path, then noindex + no-store are always set', () => {
    const headers = buildSecurityHeaders(ctx({ origin: 'ADMIN', path: '/signin' }));
    expect(headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(headers['cache-control']).toBe('private, no-store');
  });

  it('given a public media response, then CORP is cross-origin', () => {
    const headers = buildSecurityHeaders(ctx({ origin: 'PUBLIC', path: '/logo.woff2' }));
    expect(headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('then the constant §19.8.3 rows carry their exact values and the banned rows are absent', () => {
    const headers = buildSecurityHeaders(ctx({ origin: 'PUBLIC', path: '/' }));
    expect(headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains; preload');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(headers['cross-origin-embedder-policy']).toBe('credentialless');
    expect(headers['permissions-policy']).toContain('payment=()');
    expect(headers['permissions-policy']).not.toContain('payment=(self)');
    expect(headers['reporting-endpoints']).toBe('csp="/api/csp-report"');
    expect(headers).not.toHaveProperty('x-powered-by');
    expect(headers).not.toHaveProperty('access-control-allow-origin');
    // Report-Only runs alongside the enforcing policy at all times (§19.6.3).
    expect(headers['content-security-policy-report-only']).toContain("default-src 'none'");
  });
});

describe('buildCsp — the dev relaxation (§ dev note): strict in prod/test, loosened only under next dev', () => {
  it('given ctx.dev true, then script-src gains unsafe-eval and the Trusted-Types directives are dropped', () => {
    // next dev's HMR / React-refresh use eval + innerHTML, which the strict prod policy refuses.
    const devCsp = buildCsp(ctx({ dev: true }));
    expect(directiveOf(devCsp, 'script-src')).toContain("'unsafe-eval'");
    expect(devCsp).not.toContain('require-trusted-types-for');
    expect(devCsp).not.toContain('trusted-types ');
  });

  it('given ctx.dev absent/false (prod + NODE_ENV=test), then no unsafe-eval and Trusted Types enforce', () => {
    const prodCsp = buildCsp(ctx({}));
    expect(directiveOf(prodCsp, 'script-src')).not.toContain("'unsafe-eval'");
    expect(prodCsp).toContain("require-trusted-types-for 'script'");
    expect(prodCsp).toContain('trusted-types default nextjs');
  });

  it('given the frozen 404 (nonce null) even with dev true, then script-src stays none — dev never adds eval to a null-nonce policy', () => {
    const frozenDev = buildCsp(ctx({ origin: 'ADMIN', nonce: null, dev: true }));
    expect(directiveOf(frozenDev, 'script-src')).toBe("script-src 'none'");
    expect(frozenDev).not.toContain("'unsafe-eval'");
  });
});
