import { defineConfig, devices } from '@playwright/test';

/**
 * The Console's own Playwright project (phase 31c §6, AC 9).
 *
 * It is SEPARATE from the storefront's because the two are separate deployables on separate
 * origins with separate env parses (`SEC-201`), and because this suite needs something no
 * storefront spec does: **Chrome DevTools' virtual authenticator**, driven over CDP, so that a
 * whole WebAuthn ceremony runs in a real browser with no human thumb.
 *
 * `next start`, not `next dev`: a Turbopack dev server on the same tree as another one is how
 * false failures happen, and a production build is what the acceptance criteria are about anyway.
 */

/**
 * PORT 3101, NOT 3001. The Console's own dev port is 3001 and it is frequently taken on a
 * developer's machine; a Playwright `webServer` with `reuseExistingServer` will happily reuse
 * WHATEVER is there and the whole suite then tests somebody else's app. A dedicated port, with
 * `ADMIN_ORIGIN` and `WEBAUTHN_RP_ORIGIN` moved to match it, cannot do that — and the fact that
 * the `Origin` check (AC-S7) refuses a mismatch is itself proof the three agree.
 */
const PORT = 3101;
const BASE_URL = `http://localhost:${String(PORT)}`;

export default defineConfig({
  testDir: './e2e',
  // The database sockets are closed here and NOWHERE else — a spec file that ended them in its
  // own `afterAll` closed the pool the next spec file had not opened yet. See `closePools`.
  globalTeardown: './e2e/_global-teardown.ts',
  // The specs share one `AdminUser` fixture each, but they also share the virtual authenticator
  // state of one browser context, so they run one at a time.
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // Run from THIS package (Playwright's default cwd is the config's directory), so the
    // command needs no workspace filter and no shell-specific port variable.
    //
    // `next start` (the production build served by the production server), not `next dev`: the admin
    // origin serves `script-src 'none'` on every response except the nonce-bearing React shell
    // (SEC-262), and Next's DEV scripts (HMR, inline bootstrap) are not nonce'd — so under `next dev`
    // the shell never hydrates and every control is dead. `next start` serves nonce'd,
    // `strict-dynamic` scripts that DO load. A `pnpm --filter @repo/console build` must precede this.
    command: `npx next start --port ${String(PORT)}`,
    env: {
      // dotenv never overwrites a variable that is already set, so these win over `.env`.
      ADMIN_ORIGIN: BASE_URL,
      WEBAUTHN_RP_ORIGIN: BASE_URL,
      WEBAUTHN_RP_ID: 'localhost',
      // Hold the RUNTIME NODE_ENV at `test`, not `production` (`next start` keeps a pre-set value).
      // The build is an ordinary production build (React production — no Strict-Mode double-invoke,
      // so every existing console spec is unaffected), but the dev-only `_dev/console-form` harness
      // reads NODE_ENV at RUNTIME (`isConsoleFormHarnessEnabled`), so `test` leaves it reachable for
      // its specs. Real production runs `next start` with NODE_ENV=production, where it 404s (AC-6).
      NODE_ENV: 'test',
      // Phase 35h — WELL-FORMED TEST Cloudinary credentials so the signing route produces a real
      // signature under test (the DEGRADED path is for production-unconfigured, not the test). There
      // is NO real Cloudinary here: the browser → Cloudinary upload leg is STUBBED by Playwright
      // route interception in the media specs. These are not secrets and reach no real account.
      CLOUDINARY_CLOUD_NAME: 'test-cloud',
      CLOUDINARY_API_KEY: 'test-key-000000000000',
      CLOUDINARY_API_SECRET: 'test-secret-0000000000000000000000',
    },
    // `/signin`, not `/`. Playwright treats a 404 as "not ready yet", and `/` on this origin
    // answers a stranger with the generic 404 by design (`SEC-236`) — so the readiness probe has
    // to be the one public 200 there is.
    url: `${BASE_URL}/signin`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
