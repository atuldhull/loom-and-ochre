import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Phase 12B: `server-only` throws at import under plain Node (Vitest). The content specs
// import adapter files that correctly carry `import 'server-only'`, so the `content` project
// aliases it to an empty stub — the real fence is enforced in the Next build (AC 6).
const SERVER_ONLY_STUB = fileURLToPath(
  new URL('./tests/content/server-only-stub.ts', import.meta.url),
);

// Phase 12C: `next/cache`'s `revalidateTag` only runs inside Next's request scope; in bare
// Vitest it throws. The `api` project aliases it to a deterministic stub the route and the
// spec both share, so the exact revalidated tag set is assertable and a throw is injectable.
const NEXT_CACHE_STUB = fileURLToPath(new URL('./tests/api/next-cache-stub.ts', import.meta.url));

// Playwright specs are not Vitest specs. If Vitest picks up apps/storefront/e2e it will import
// @playwright/test and die, so every project excludes it explicitly.
const E2E = ['**/apps/storefront/e2e/**'];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'core',
          // The domain's own tests live beside the domain; `tests/core/**` mirrors it for the specs
          // that are about a module rather than inside it (canon §8, Tests). `tests/seo/**` is the
          // content-page structured-data fixture set (phase 14a) — pure, node-only, over `core/seo`.
          include: [
            'packages/core/src/**/*.test.ts',
            'tests/core/**/*.test.ts',
            'tests/seo/**/*.test.ts',
          ],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'tooling',
          // tests/ci proves the money CI guards by spawning them against fixture trees.
          include: [
            'tests/*.test.ts',
            'tests/lint/**/*.test.ts',
            'tests/ci/**/*.test.ts',
            // Phase 12A: the DM-10 CMS-boundary gate and the schema allowlists are pure,
            // node-only boundary checks — the same class of guard as tests/lint and tests/ci.
            'tests/sanity/**/*.test.ts',
          ],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
          // These specs boot a real ESLint with the real config and lint real source text. That is
          // the point of them — and with the type-aware project service it costs several seconds on
          // the first call. 5s is not enough; the default would flake in CI.
          testTimeout: 30_000,
        },
      },
      {
        // Phase 15c: `adapters/indexnow/client.ts` correctly carries `import 'server-only'`
        // (the key and the submission are server-side, always), which throws under plain Node.
        // Same stub, same reasoning, as the `content` project above; the real fence is the
        // Next build.
        resolve: { alias: { 'server-only': SERVER_ONLY_STUB } },
        test: {
          // Pure URL/string logic in adapters/ (phase 07c opened adapters/cloudinary; phase 8a
          // extends both the adapter and this project's contents).
          name: 'adapters',
          include: ['tests/adapters/**/*.test.ts'],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
        },
      },
      {
        test: {
          // Pure app-side logic in apps/storefront/src/lib (phase 07d opened lib/seo; the
          // routes' pure helpers are unit-tested here, never through a browser).
          name: 'storefront',
          include: ['tests/lib/**/*.test.ts'],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
        },
      },
      {
        // Phase 12B: the CMS content pipe — the last-good cache, the Zod/DM-10 mapper and the
        // pure key function. Node-only; `server-only` aliased to an empty stub (see above).
        resolve: { alias: { 'server-only': SERVER_ONLY_STUB } },
        test: {
          name: 'content',
          // Phase 12D adds .tsx: the Portable Text renderer and the productBlock split are
          // React trees rendered to static markup in plain node (no jsdom needed).
          include: ['tests/content/**/*.test.{ts,tsx}'],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
          // The 12D specs prove the productBlock/Setting reads against the REAL Postgres
          // (docker-compose.dev.yml), through the same wsproxy the db project uses — the 4b
          // trap: round trips flake at 5s under full-suite parallel load.
          testTimeout: 30_000,
        },
      },
      {
        // Phase 12C: the Sanity revalidation webhook route handler. It runs against a REAL
        // Postgres (the WebhookEvent unique index and the row-lock race under concurrency
        // cannot be proven against a mock, canon §8), so it lives beside the `db` project's
        // needs — Node env, a long timeout, and `import { pools }` for cleanup. `server-only`
        // is aliased to the empty stub because the route imports the 12B adapters, which
        // correctly carry `import 'server-only'`; the real fence is the Next build.
        resolve: { alias: { 'server-only': SERVER_ONLY_STUB, 'next/cache': NEXT_CACHE_STUB } },
        test: {
          name: 'api',
          include: ['tests/api/**/*.test.ts'],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
          testTimeout: 30_000,
        },
      },
      {
        // Phase 14e: the first server actions in the repo. `actions/_mutation.ts` is proven
        // against a REAL Postgres (an AuditLog row written in the SAME transaction, and the
        // handler's row disappearing when the audit write fails, cannot be proven against a
        // mock — canon §8), so it gets the db project's Node env and long timeout.
        // `server-only` is aliased to the empty stub because the action correctly carries it;
        // the real fence is the Next build.
        resolve: { alias: { 'server-only': SERVER_ONLY_STUB } },
        test: {
          name: 'actions',
          include: ['tests/actions/**/*.test.ts'],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
          testTimeout: 30_000,
          // The console rate-limiter's burst counter has a Redis primary tier and a Postgres
          // fallback; these specs read the Postgres tier and so require Redis UNCONFIGURED (their
          // stated premise, and how CI runs). Locally the storefront's content-cache Upstash shim
          // sets UPSTASH_REDIS_REST_URL, which would otherwise satisfy the console's Redis too and
          // send the burst to Redis instead of Postgres. Unconfigure it for this project only.
          env: { UPSTASH_REDIS_REST_URL: 'unconfigured', UPSTASH_REDIS_REST_TOKEN: 'unconfigured' },
        },
      },
      {
        // Phase 30a: the admin origin (`apps/console`). It is a SECOND deployable with its own
        // env parse, so nothing here may import `@repo/env` — and nothing here needs a database.
        // jsdom, because the `/signin` view is rendered and run through axe-core; the frozen
        // 404 and the header set are pure and do not care either way.
        //
        // The React plugin is REQUIRED here, not optional: `apps/console/tsconfig.json` sets
        // `jsx: 'preserve'` (Next compiles the JSX itself), so without a plugin that owns the
        // JSX transform, Vite leaves it alone and import analysis dies on "invalid JS syntax".
        plugins: [react()],
        // Phase 30b: the console's server modules carry `import 'server-only'` where they touch
        // a pool or a Redis credential. Same stub, same reasoning, as the `content` project —
        // the real fence is the Next build.
        resolve: { alias: { 'server-only': SERVER_ONLY_STUB } },
        test: {
          name: 'admin-console',
          include: ['tests/console/**/*.test.{ts,tsx}'],
          // Phases 30d/30e: the session and OIDC specs talk to a REAL Postgres through the Neon
          // driver's WebSocket, which jsdom's `WebSocket` shim does not carry — they run in the
          // `console-db` project below, under Node.
          exclude: [
            ...E2E,
            '**/node_modules/**',
            'tests/console/session*.test.{ts,tsx}',
            'tests/console/oidc-*.test.{ts,tsx}',
            'tests/console/rate-limit-routes.test.ts',
            // Phase 31b: same reason, and it cost an afternoon to find. A db-backed spec left in
            // this project runs under JSDOM, whose `WebSocket` shim the Neon driver cannot use —
            // so every query hangs for 20 s and the failure looks like database contention rather
            // than a misplaced file. **A new `tests/console/*` spec that touches Postgres MUST be
            // named here and in `console-db` below.**
            'tests/console/admin-gate.integration.test.ts',
            'tests/console/admin-session-actions.test.ts',
          ],
          environment: 'jsdom',
          // `genericAdminNotFound` sleeps for SEC-237's 400 ms floor on every call, and the
          // timing spec calls it several times. The 5 s default is not enough.
          testTimeout: 30_000,
        },
      },
      {
        // Phase 30d: the admin session — minted, hashed, three clocks, revoked — against a REAL
        // Postgres (docker-compose.dev.yml). The row IS the session: "the raw token is not in the
        // table", "lastSeenAt moved but expiresAt did not" and "the same cookie is dead on the
        // next request" are all statements about Postgres, and a mock proves none of them
        // (canon §8, Tests).
        //
        // Node, not jsdom, because the Neon driver opens a real WebSocket. The React plugin is
        // needed because the `/signin` redirect spec imports `page.tsx`, and
        // `apps/console/tsconfig.json` sets `jsx: 'preserve'`. `server-only` gets the usual empty
        // stub — the real fence is the Next build.
        plugins: [react()],
        resolve: { alias: { 'server-only': SERVER_ONLY_STUB } },
        test: {
          // Phase 30e widened this project from "the session" to "every console spec that needs
          // a real database": the OIDC callback writes `Session`, `AdminUser` and `AuditLog`
          // rows, the route-level limiter cases count real `AdminSignInAttempt` windows, and
          // `SEC-204`'s timing measurement runs the real route end to end. Hence `console-db`.
          name: 'console-db',
          include: [
            'tests/console/session*.test.{ts,tsx}',
            'tests/console/oidc-*.test.{ts,tsx}',
            'tests/console/rate-limit-routes.test.ts',
            // Phase 31b: the gate and the three session actions. Both talk to the REAL Postgres
            // with the client stubbed hostile — "exactly one AuditLog row for 10,000 denials",
            // "the revocation rolls back when the audit write fails" and "the stored ip moved"
            // are all statements about Postgres, and a mock proves none of them (canon §8).
            'tests/console/admin-gate.integration.test.ts',
            'tests/console/admin-session-actions.test.ts',
            'tests/security/**/*.test.ts',
          ],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
          // `genericAdminNotFound` sleeps for SEC-237's 400 ms floor on every 404, and these
          // specs assert several of them against a real database.
          testTimeout: 30_000,
          // Same reason as the `actions` project: the gate's burst-counter specs read the Postgres
          // fallback tier and require Redis UNCONFIGURED (as CI runs). The local content-cache
          // Upstash shim would otherwise absorb the burst into Redis. Unconfigure it here only.
          env: { UPSTASH_REDIS_REST_URL: 'unconfigured', UPSTASH_REDIS_REST_TOKEN: 'unconfigured' },
        },
      },
      {
        // Phase 35e: the media write path, the signing route and the zoom job, end to end against
        // a REAL Postgres with the client stubbed hostile — the same class as `console-db` and
        // `actions` (an AuditLog row in the same transaction, the alt-text refusal INSIDE the
        // action, the ownership check by the full (productId, clientQueueId) key: a mock proves
        // none of them, canon §8). Node, because the Neon driver opens a real WebSocket the JSDOM
        // shim cannot use; the React plugin because the shared console helpers pull `page.tsx`;
        // `server-only` aliased to the empty stub (the real fence is the Next build). Redis is
        // UNCONFIGURED so the kernel's velocity limiter reads the Postgres tier, exactly as CI runs.
        plugins: [react()],
        resolve: { alias: { 'server-only': SERVER_ONLY_STUB } },
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
          testTimeout: 30_000,
          env: { UPSTASH_REDIS_REST_URL: 'unconfigured', UPSTASH_REDIS_REST_TOKEN: 'unconfigured' },
        },
      },
      {
        test: {
          name: 'db',
          // Integration against a REAL Postgres (docker-compose.dev.yml / the CI db job) —
          // FOR UPDATE locks, grants and triggers cannot be proven against a mock (canon §8,
          // Tests). Importing @repo/db pulls @repo/env, which FAILS LOUDLY if
          // DATABASE_URL_UNPOOLED is absent — a green suite that quietly tested nothing is
          // worse than a red one.
          include: ['tests/db/**/*.test.ts'],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
          testTimeout: 30_000,
          // These specs assert GLOBAL catalogue state ("no toys L1 exists", "the seed is
          // idempotent") on the one shared database, while other projects (e.g. `actions`'
          // product-publish) briefly COMMIT fixture rows such as a `toys` Category. So this project
          // runs AFTER every other project (a later group) and one file at a time — otherwise a
          // neighbour's in-flight fixture fails an unrelated assertion.
          sequence: { groupOrder: 1 },
          fileParallelism: false,
        },
      },
      {
        // Phase 49B: the fail-closed write-path limiter, `enforce()`. The fail-closed integration
        // spec drives it with injected fake `CounterStore`s (Redis up, Redis down, both down), so
        // it needs no live database — but importing `lib/rate-limit.ts` pulls the real default
        // stores (Upstash client + the Postgres counter repo), which carry `import 'server-only'`
        // and read `@repo/env`; hence the empty stub and the same Redis-UNCONFIGURED premise as the
        // `actions` project. The policy and coupon specs are pure and run here too.
        resolve: { alias: { 'server-only': SERVER_ONLY_STUB } },
        test: {
          name: 'rate-limit',
          include: ['tests/rate-limit/**/*.test.ts'],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'node',
          testTimeout: 30_000,
          env: { UPSTASH_REDIS_REST_URL: 'unconfigured', UPSTASH_REDIS_REST_TOKEN: 'unconfigured' },
        },
      },
      {
        // The design system renders, so it needs a DOM. Phase 1 bans Vitest globals: every test
        // file imports describe/it/expect explicitly, here as everywhere else.
        plugins: [react()],
        test: {
          name: 'ui',
          include: ['tests/ui/**/*.test.{ts,tsx}'],
          exclude: [...E2E, '**/node_modules/**'],
          environment: 'jsdom',
          setupFiles: ['./tests/ui/setup.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: [
        '**/packages/core/src/**/*.ts',
        // Phase 30b AC 9: the admin sign-in limiter is auth code and carries the same ≥95%
        // branch gate as money. It lives in the console app, so the include list has to name it.
        '**/apps/console/src/server/rate-limit.ts',
        // Phase 30d AC 11: the admin session is auth code — same ≥95% gate.
        '**/apps/console/src/server/session.ts',
        // Phase 30e AC 14: the door. The callback, the OIDC mechanics and the audit writer are
        // the most dangerous auth code in the build and carry the same ≥95% gate.
        '**/apps/console/src/server/oidc.ts',
        '**/apps/console/src/server/audit.ts',
        '**/apps/console/src/app/api/admin/oidc/callback/route.ts',
        // Phase 31b: the gate, the three session actions and the alert writer. This is the most
        // dangerous auth code in the build — the one function every admin mutation will call —
        // and it carries the same ≥95 % branch gate as money.
        '**/apps/console/src/actions/_guard.ts',
        '**/apps/console/src/actions/admin-session.ts',
        '**/apps/console/src/server/alerts.ts',
        // Phase 31c: the five passkey ceremonies and the two recovery-code actions. They decide
        // what a WebAuthn assertion MEANS — a factor, a step-up for one class, or a cloned
        // authenticator — and that is auth, so the same ≥95 % branch gate as money and stock.
        '**/apps/console/src/actions/admin-auth.ts',
        '**/apps/console/src/actions/admin-recovery.ts',
      ],
      exclude: ['**/*.test.ts'],
      // Money is ≥95% branch coverage — a gate, not a hope (Phase 3 §6). A number in a
      // config file is checkable; "we tested it well" is not. Inventory and authz join
      // this list in their own phases.
      thresholds: {
        // Stock-facing copy: the badge is the NN-02 surface (phase 7A AC 13).
        'packages/core/src/catalog/badge.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Phase 9a AC 12: the availability projection and the delivery promise are stock-
        // and promise-facing — ≥95% branches, gated, not hoped (_context.md §8).
        'packages/core/src/catalog/availability.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'packages/core/src/shipping/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'packages/core/src/money/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Phase 10D §6: the JSON-LD path carries money (Offer.price) and availability —
        // the same ≥95% gate as the surfaces it must never contradict.
        'packages/core/src/seo/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Phase 14e §5 AC 3: core/spam is the AUTH-SHAPED surface of phase 14 — the honeypot,
        // the signed timing token and the fail-closed rate limiter. Same ≥95% gate as money.
        // Phase 30b §4.7 / AC 9: AUTH. The two gates of D5 and the fail-closed sign-in limiter
        // are the third of the three areas canon §7 puts at ≥95% branches, alongside money and
        // stock. A `catch` that returned 'ALLOW' would be an uncovered branch here first.
        // Phase 31a AC 10: `core/authz` is the seven-step default-deny kernel plus the recovery
        // codes. AUTH — the third of canon §7's three ≥95% areas, alongside money and stock. A
        // branch that silently allowed would be an uncovered branch here first.
        // Phase 32a AC 8: `core/access` is the capability matrix and the one derivation of an
        // actor mode — AUTH, the third of canon §7's three ≥95% areas, alongside money and
        // stock. A permissive fallback branch would be an uncovered branch here first.
        'packages/core/src/access/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Phase 32b AC 8: `core/audit` is the SEC-248 field policy and the one money serialiser
        // on the way into an append-only ledger that is retained forever and can never be
        // corrected. A branch that let a token through would be an uncovered branch here first.
        'packages/core/src/audit/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'packages/core/src/authz/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'packages/core/src/admin-auth/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'apps/console/src/server/rate-limit.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Phase 30d §4.6 / AC 11: mint, resolve, the three invalidity clocks and the cookie
        // attributes. AUTH — the third of canon §7's three ≥95% areas.
        'apps/console/src/server/session.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Phase 30e AC 14: the door — the callback's ordered gauntlet, the OIDC mechanics and
        // the one place this app writes to `AuditLog`. AUTH, so ≥95% branches like the rest.
        'apps/console/src/server/oidc.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'apps/console/src/server/audit.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'apps/console/src/app/api/admin/oidc/callback/route.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Phase 31b: `assertAdminAction` is THE gate. A branch that silently allowed would be an
        // uncovered branch here first, which is the whole reason this number is a gate.
        'apps/console/src/actions/_guard.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'apps/console/src/actions/admin-session.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'apps/console/src/server/alerts.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Phase 31c: the ceremonies decide what a WebAuthn answer MEANS — a factor, a step-up for
        // exactly one class, or a cloned authenticator. A branch that silently allowed would be an
        // uncovered branch here first.
        'apps/console/src/actions/admin-auth.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'apps/console/src/actions/admin-recovery.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        'packages/core/src/spam/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
        // Phase 49B §4: `core/rate-limit` is the pure policy for every public write — auth-adjacent
        // (it decides whether a write proceeds), so the same ≥95% branch gate as money, stock and
        // the spam limiter it generalises.
        'packages/core/src/rate-limit/**/*.ts': {
          branches: 95,
          functions: 95,
          lines: 95,
          statements: 95,
        },
      },
    },
  },
});
