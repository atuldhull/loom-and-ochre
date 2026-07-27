import { describe, expect, it } from 'vitest';

import {
  ADMIN_NOT_FOUND_HTML,
  ADMIN_TIMING_FLOOR_MS,
  adminNotFoundHeaders,
  genericAdminNotFound,
} from '../../apps/console/src/server/not-found-response';

/**
 * Phase 30a §2.2 — the one 404 on the admin origin.
 *
 * `SEC-204` / `SEC-213` / `SEC-236` / `SEC-237` all reduce to one property: a stranger must not
 * be able to tell "not allowlisted" from "no such page", by body, status, headers OR timing.
 * These are the tests of that property at the source, one call away from the route handlers.
 */

function headerMap(response: Response): Record<string, string> {
  const entries: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    entries[name] = value;
  });
  return entries;
}

describe('genericAdminNotFound', () => {
  it('given any caller, when it answers, then the status is 404', async () => {
    const response = await genericAdminNotFound(Date.now());
    expect(response.status).toBe(404);
  });

  it('given the frozen body, when it is inspected, then it carries no script of any kind', () => {
    expect(ADMIN_NOT_FOUND_HTML).not.toMatch(/<script/i);
    expect(ADMIN_NOT_FOUND_HTML).not.toMatch(/\son[a-z]+\s*=/i);
    // SEC-204: nothing brand-specific, nothing that confirms which host was reached.
    expect(ADMIN_NOT_FOUND_HTML).not.toMatch(/console/i);
    expect(ADMIN_NOT_FOUND_HTML).not.toMatch(/admin/i);
    expect(ADMIN_NOT_FOUND_HTML).not.toMatch(/sign ?in/i);
    // …and no link out of it, which would be a path a stranger could learn.
    expect(ADMIN_NOT_FOUND_HTML).not.toMatch(/<a[\s>]/i);
  });

  it('given two calls, when both answer, then body and header map are identical', async () => {
    const [first, second] = await Promise.all([
      genericAdminNotFound(Date.now()),
      genericAdminNotFound(Date.now()),
    ]);

    expect(await first.text()).toBe(ADMIN_NOT_FOUND_HTML);
    expect(await second.text()).toBe(ADMIN_NOT_FOUND_HTML);
    expect(headerMap(first)).toStrictEqual(headerMap(second));
  });

  it('given the response, when its headers are read, then no Set-Cookie is present at all', async () => {
    const response = await genericAdminNotFound(Date.now());
    // It sets no cookie AND clears none: a `Set-Cookie` that expires something would itself be
    // a signal that a session cookie exists on this origin.
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(Object.keys(headerMap(response))).not.toContain('set-cookie');
  });

  it('given the frozen header map, when it is compared to the emitted headers, then they match', async () => {
    const response = await genericAdminNotFound(Date.now());
    expect(headerMap(response)).toStrictEqual(adminNotFoundHeaders());
  });

  it('given the emitted headers, when they are read, then the nonce-free CSP and the full admin set are present', () => {
    const headers = adminNotFoundHeaders();

    // The whole point of the nonce-free CSP: the header bytes are constant across requests.
    // Phase 49A: the value now comes from `@repo/core/security`'s one builder (`nonce: null`).
    expect(headers['content-security-policy']).toContain("script-src 'none'");
    expect(headers['content-security-policy']).not.toContain('nonce-');
    expect(headers['content-security-policy']).toContain("default-src 'none'");
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['content-security-policy']).toContain("object-src 'none'");
    expect(headers['content-security-policy']).toContain("base-uri 'none'");
    expect(headers['content-security-policy']).toContain("form-action 'self'");
    // SEC-260 / SEC-262: the ONE third-party origin the admin reaches is Cloudinary's signed-upload
    // endpoint, in connect-src only. Sentry is unconfigured in M1, so it does not appear yet.
    expect(headers['content-security-policy']).toContain("connect-src 'self' https://api.cloudinary.com");
    expect(headers['content-security-policy']).toContain("require-trusted-types-for 'script'");
    // §19.6.3: the report-only policy runs alongside the enforcing one at all times.
    expect(headers['content-security-policy-report-only']).toContain("script-src 'none'");

    expect(headers['cache-control']).toBe('private, no-store');
    expect(headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(headers['cross-origin-embedder-policy']).toBe('credentialless');
    expect(headers['x-frame-options']).toBe('DENY');
    // Phase 49A §19.8.3: the full "deny everything unused" list, `payment=()` on the admin origin
    // (SEC-207 — no checkout here) and everywhere (hosted checkout, NFR-SEC-270).
    expect(headers['permissions-policy']).toBe(
      'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), usb=(), payment=(), interest-cohort=()',
    );
    expect(headers['reporting-endpoints']).toBe('csp="/api/csp-report"');
    expect(headers['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains; preload',
    );
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['content-type']).toBe('text/html; charset=utf-8');

    // SEC-223: the admin origin sets this for nothing, ever. And no X-Powered-By fingerprint.
    expect(headers).not.toHaveProperty('access-control-allow-origin');
    expect(headers).not.toHaveProperty('x-powered-by');
  });

  it('given a start time, when the response resolves, then it is never earlier than the timing floor', async () => {
    // SEC-237. Measured from `startedAt`, the value the route handler captures on its first
    // line — so the floor covers the whole request, not what is left after the work.
    const startedAt = Date.now();
    await genericAdminNotFound(startedAt);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(ADMIN_TIMING_FLOOR_MS);
  });

  it('given work that already took longer than the floor, when it answers, then it does not sleep again', async () => {
    const startedAt = Date.now() - 5_000;
    const before = Date.now();
    await genericAdminNotFound(startedAt);
    // The floor is a MINIMUM, not an added delay: a slow lookup must not become a slower one.
    expect(Date.now() - before).toBeLessThan(ADMIN_TIMING_FLOOR_MS);
  });
});
