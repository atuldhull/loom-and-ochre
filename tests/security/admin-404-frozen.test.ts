import {
  ADMIN_NOT_FOUND_HTML,
  adminNotFoundHeaders,
  genericAdminNotFound,
} from '../../apps/console/src/server/not-found-response';
import { describe, expect, it } from 'vitest';

/**
 * Phase 49A — THE LANDMINE (`SEC-213`, phase 30). Written FIRST, before the middleware moved to the
 * shared `buildCsp`.
 *
 * The CSP work's whole job is a fresh nonce per response. Applied blindly to the admin origin, that
 * REGRESSES a shipped security property: every response from `genericAdminNotFound()` must carry a
 * FIXED, nonce-free `script-src 'none'` policy, byte-identical in header bytes AND body bytes across
 * requests — the enumeration-oracle defence. `buildCsp` mints a nonce only for React-rendering
 * responses; the generic-404 path calls it with `nonce: null`. This spec proves the property held
 * through the refactor. (`tests/console/not-found-response.test.ts` is the phase-30 net at the
 * source; this is the phase-49A net stated in the security suite where 49H's CI will run it.)
 */

function headerMap(response: Response): Record<string, string> {
  const entries: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    entries[name] = value;
  });
  return entries;
}

describe('the admin generic-404 is frozen through the buildCsp refactor (SEC-213)', () => {
  it('given two requests to a nonexistent admin path, then the header maps are byte-identical', async () => {
    const [first, second] = await Promise.all([
      genericAdminNotFound(Date.now()),
      genericAdminNotFound(Date.now()),
    ]);
    expect(headerMap(first)).toStrictEqual(headerMap(second));
  });

  it('given two requests, then the bodies are byte-identical and equal the frozen document', async () => {
    const [first, second] = await Promise.all([
      genericAdminNotFound(Date.now()),
      genericAdminNotFound(Date.now()),
    ]);
    expect(await first.text()).toBe(ADMIN_NOT_FOUND_HTML);
    expect(await second.text()).toBe(ADMIN_NOT_FOUND_HTML);
  });

  it('given the frozen headers, then the CSP is nonce-free script-src none', () => {
    const csp = adminNotFoundHeaders()['content-security-policy'] ?? '';
    expect(csp).toContain("script-src 'none'");
    expect(csp).not.toContain('nonce-');
  });

  it('given the frozen response, then it carries NO nonce token in any header', async () => {
    const map = headerMap(await genericAdminNotFound(Date.now()));
    for (const value of Object.values(map)) expect(value).not.toContain('nonce-');
  });

  it('given the frozen response, then there is no Set-Cookie and no Access-Control-Allow-Origin', async () => {
    const response = await genericAdminNotFound(Date.now());
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(response.headers.has('access-control-allow-origin')).toBe(false);
  });

  it('given the frozen response, then the status is 404', async () => {
    expect((await genericAdminNotFound(Date.now())).status).toBe(404);
  });
});
