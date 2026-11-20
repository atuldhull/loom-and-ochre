// dotenv must load before the schema parses (§1.2.4): drizzle.config.ts, db/migrate.ts and the
// Vitest db project run in bare Node, where nothing loads `.env` for us. The path is found by
// walking up from the CWD to the workspace marker, because the CWD differs by caller (repo
// root for vitest/tsx, apps/storefront for `next dev/build`) — and because `import.meta.url`
// is NOT bundler-safe: under Turbopack it resolves into the build artifact and the URL comes
// from another realm, which dotenv rejects. Next.js loads its own env files as well; dotenv
// never overwrites a variable that is already set, so the two loaders cannot fight. Where no
// .env exists (Vercel, CI), dotenv is a quiet no-op and the platform's variables stand alone.
import { config as loadDotenv } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

function repoRoot(): string {
  let dir = process.cwd();
  for (;;) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return process.cwd(); // no marker above us; fall back to CWD
    dir = parent;
  }
}

loadDotenv({ path: path.join(repoRoot(), '.env'), quiet: true });

/**
 * The proxy topologies this deployment knows how to be. Exported so the one function that reads
 * a forwarding header can take the mode as a typed argument rather than reaching for `env`
 * itself — which is what makes it a pure, testable function (`_request-context.ts`).
 */
export const TRUSTED_PROXY_MODES = ['none', 'vercel', 'x-forwarded-for'] as const;

export type TrustedProxy = (typeof TRUSTED_PROXY_MODES)[number];

/**
 * The only place in the repository that reads `process.env` (canon §8, Env vars).
 * Parsed once, at module load. Anything importing `env` refuses to boot on a missing or
 * malformed value. A lint rule (`no-restricted-properties` on `process.env`) enforces the
 * boundary everywhere else; this file is the single allow-list entry.
 *
 * Phase 1 kept this parse at apps/storefront/src/env.ts. Phase 3 moved it here because
 * `@repo/db` needs `DATABASE_URL` and a package must not import from an app (§1.2.1).
 * The storefront file still exists and re-exports, so every Phase-1/2 import site compiles.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  // --- Database (Phase 3) ------------------------------------------------------------------
  // Pooled for request-path queries; unpooled for migrations and SELECT … FOR UPDATE
  // transactions (canon §8, Env vars). Server-only: never NEXT_PUBLIC_*.
  DATABASE_URL: z.url(),
  DATABASE_URL_UNPOOLED: z.url(),
  // Phase 06a: `pnpm db:reset` drops the whole schema. Against a non-local host it refuses
  // unless this explicit opt-in is set. Optional, default unset — never set in production.
  DB_RESET_ALLOWED: z.enum(['true', 'false']).optional(),

  // --- Storefront --------------------------------------------------------------------------
  NEXT_PUBLIC_SITE_URL: z.url().default('http://localhost:3000'),
  // D1: INR is the default display and settlement currency.
  NEXT_PUBLIC_DEFAULT_CURRENCY: z.enum(['INR', 'USD']).default('INR'),
  // NB (phase 34g / NN-07): the shop name was a brand NEXT_PUBLIC_* env var until 34g moved it into
  // an owner-editable `Setting` row (`Setting.brandName`, read via `db/repositories/settings`). A
  // brand NEXT_PUBLIC_* is baked into the client bundle at build time — un-editable — which is
  // exactly why it was wrong. Do not reintroduce it; `scripts/check-brand-name-setting.ts` fails
  // the build if any source names that variable again.
  // Phase 07c: the DAM's cloud name (canon §7.26 names it; PRD §20.8.3 "Content & media").
  // Server-only — card URLs are built in Server Components. Until the real account exists
  // (phase 8a wires the full loader) the default points at a cloud that serves nothing, so in
  // dev every card image 404s HONESTLY and the §6.14.2 sunken-placeholder state renders. The
  // API key/secret are NOT declared here — nothing uploads yet, and an unused secret name in
  // the schema is an invitation to paste a value.
  CLOUDINARY_CLOUD_NAME: z.string().min(1).default('unconfigured'),

  // --- CMS: Sanity (Phase 12B) -------------------------------------------------------------
  // Words-only CMS (canon §3). ALL server-only — none is NEXT_PUBLIC_*. We read the PUBLISHED
  // perspective over the CDN, so there is NO read token (phase 12B §2.2). Until a real project
  // exists these stay on the honest UNCONFIGURED default and every read DEGRADES to last-good —
  // correct current state, not a defect (the phase's hard rules). SANITY_WEBHOOK_SECRET is
  // declared here so the app boots with a complete env schema; phase 12C's webhook route is
  // its only reader — it is never read outside a route handler.
  SANITY_PROJECT_ID: z.string().min(1).default('unconfigured'),
  SANITY_DATASET: z.string().min(1).default('production'),
  SANITY_API_VERSION: z.string().min(1).default('2025-01-01'),
  SANITY_WEBHOOK_SECRET: z.string().min(1).default('unconfigured'),

  // --- Cache / rate limits: Upstash Redis (Phase 12B) --------------------------------------
  // The FAST PATH only — Postgres is always the system of record (_context.md §3). Server-only.
  // The last-good content cache (FR-CMS-006) and phase 12C's webhook limiter read these. On the
  // UNCONFIGURED default the client reports Redis "down" and `withLastGood` degrades write-
  // through without ever breaking a read — a dead cache is a correct dev state, not a defect.
  UPSTASH_REDIS_REST_URL: z.string().min(1).default('unconfigured'),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1).default('unconfigured'),

  // --- Form spam defence (Phase 14e) -------------------------------------------------------
  // The HMAC pepper behind the ROTATING honeypot field name and the signed form token
  // (core/spam/form-token.ts; SEC-007, PRD §19.11.2). Server-only, and NEVER NEXT_PUBLIC_* —
  // a leaked pepper lets a bot compute today's honeypot name and forge a "rendered 10 minutes
  // ago" timestamp, which is the whole defence.
  //
  // REQUIRED, with NO default, deliberately (phase 14e AC 10): a secret with a fallback value
  // is a secret nobody notices is missing, and in production that fallback would BE the secret.
  // The app refuses to boot without it. CI supplies a placeholder; it is never a real key.
  //
  // A tunable an owner might change belongs in `Setting`, not here (NN-07) — this is a secret,
  // not a tunable, and the §19.11.1 rate limits are constants in core/spam/rate-limit.ts.
  FORM_HONEYPOT_PEPPER: z.string().min(16),

  // --- Transactional email: Resend (Phase 14e, minimal; phase 27 owns the rest) -------------
  // Server-only. Until a real account exists these stay on the honest UNCONFIGURED default and
  // every send REFUSES (never a pretence of delivery) — `sendBestEffort` reports it and the
  // enquiry itself is already committed. From-address per canon §3: `mail.{BRAND}.com`.
  RESEND_API_KEY: z.string().min(1).default('unconfigured'),
  RESEND_FROM_EMAIL: z.string().min(1).default('unconfigured'),

  // --- The proxy topology (phase 14f AC 5) --------------------------------------------------
  //
  // ONE SETTING DECLARES WHAT PROXY, IF ANY, SITS IN FRONT OF US — and it governs EVERY
  // forwarding header uniformly. It replaces 14f's `TRUST_FORWARDED_FOR_HEADER`, which gated
  // only the bare `x-forwarded-for` while `x-vercel-forwarded-for` and `x-real-ip` were still
  // believed unconditionally. That was the hole: a bot setting `x-real-ip: 1.2.3.{N}` got a
  // FRESH rate-limit bucket per request and the contact-form limiter was effectively off. Two
  // flags governing one decision is the failure mode we are removing, so there is now one.
  //
  // A forwarding header is only ever worth something when a proxy we control OVERWRITES it.
  // Anything else is a string the client typed:
  //   'none'            — no proxy. NO forwarding header is believed, in any circumstance.
  //   'vercel'          — `x-vercel-forwarded-for` ONLY. The platform overwrites whatever the
  //                       client sent, so it is authoritative there and forgeable nowhere else.
  //   'x-forwarded-for' — `x-forwarded-for` ONLY, leftmost entry. See the topology warning in
  //                       `_request-context.ts`: this mode assumes a proxy that OVERWRITES the
  //                       header with the client address, not one that appends to it.
  //
  // `x-real-ip` is NEVER trusted, in any mode. It is a bare convention with no platform behind
  // it here, and trusting it was the specific defect.
  //
  // DEFAULT `'none'`, because a wrong default must fail towards refusing rather than towards
  // believing a stranger. `'none'` is also CORRECT for local development, which has no proxy —
  // so the app boots normally there and nothing needs configuring to run `pnpm dev`.
  //
  // With `'none'` every visitor shares ONE bucket, so the per-IP limit alone would lock the
  // whole site's contact form out after three submissions. `core/spam/rate-limit.ts` gives that
  // shared bucket its own, far more permissive window for exactly that reason — see
  // `ENQUIRY_SHARED_IP_WINDOW`. Fail closed on security, never into a self-inflicted outage.
  //
  // This is a deployment TOPOLOGY fact — a deployment contract, not a code default and not a
  // tunable an owner would ever change — so it is an env var and not a `Setting` (NN-07).
  TRUSTED_PROXY: z.enum(TRUSTED_PROXY_MODES).default('none'),

  // --- The revalidate seam and IndexNow (phase 15c) ----------------------------------------
  //
  // REVALIDATE_SECRET is the shared secret on `POST /api/internal/revalidate-sitemap` — the
  // JOB-08 seam that rebuilds the sitemaps and notifies IndexNow. Server-only, never
  // NEXT_PUBLIC_*, and REQUIRED WITH NO DEFAULT for the same reason FORM_HONEYPOT_PEPPER is:
  // a secret with a fallback is a secret nobody notices is missing, and in production that
  // fallback would BE the secret — here, one that can rewrite what Bing is told to crawl.
  // The app refuses to boot without it. CI supplies a placeholder; it is never a real key.
  //
  // 32 characters minimum. The route compares it in CONSTANT TIME (`crypto.timingSafeEqual`
  // over SHA-256 digests): a `!==` on this value is a timing oracle.
  REVALIDATE_SECRET: z.string().min(32),

  // INDEXNOW_KEY is OPTIONAL ON PURPOSE (phase 15c §2.2). `_context` §8 says the app refuses
  // to boot on a missing env var — and making this one required would brick every dev machine,
  // every CI run and every preview until somebody provisions a key for a feature PRD §17.6
  // marks [SHOULD]. So: unset is a first-class, pleasant state — `submitUrls` no-ops with one
  // breadcrumb and the `/{key}.txt` proof-of-ownership file 404s.
  //
  // The key is PUBLIC by design (it is the proof-of-ownership token, not a credential) but it
  // is still server-only: it is served by the proxy from this schema, never inlined into a
  // client bundle, and it is never NEXT_PUBLIC_*.
  //
  // The shape is IndexNow's own: 8–128 characters of [A-Za-z0-9-]. Validated here so a key
  // containing a slash or a dot can never bend the `/{key}.txt` path it is interpolated into.
  INDEXNOW_KEY: z
    .string()
    .regex(/^[A-Za-z0-9-]{8,128}$/)
    .optional(),

  // --- CSP allow-list hosts (phase 49A) ----------------------------------------------------
  // The vendor hosts the storefront's Content-Security-Policy allow-lists in `connect-src`, read
  // by `src/proxy.ts` and handed to `@repo/core/security`'s builder (which names no vendor —
  // §2.1). Both are OPTIONAL with no default: in M1 PostHog and Sentry have no account, so they are
  // unset, `connect-src` collapses to `'self'`, and the CSP composes cleanly with the absence. When
  // an account exists, the bare origin (`https://…`, no path) is set and joins `connect-src`.
  //
  // The Cloudinary DELIVERY host (`res.cloudinary.com`) is NOT here: it is a fixed Cloudinary
  // infrastructure host — the cloud NAME lives in the URL path (D3) — so the app passes it as a
  // constant, exactly as the console passes the signed-upload host. It is not brand config.
  //
  // `NEXT_PUBLIC_POSTHOG_HOST` is `NEXT_PUBLIC_*` because a wired PostHog would need it in the
  // browser too; it is a public analytics host, never a secret. `SENTRY_INGEST_HOST` is server-only.
  NEXT_PUBLIC_POSTHOG_HOST: z.url().optional(),
  SENTRY_INGEST_HOST: z.url().optional(),

  // Build metadata, not configuration. Never a secret.
  BUILD_SHA: z.string().min(1).default('dev'),
});

export type Env = z.infer<typeof EnvSchema>;

export const env: Env = EnvSchema.parse({
  NODE_ENV: process.env.NODE_ENV,
  DATABASE_URL: process.env.DATABASE_URL,
  DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
  DB_RESET_ALLOWED: process.env.DB_RESET_ALLOWED,
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NEXT_PUBLIC_DEFAULT_CURRENCY: process.env.NEXT_PUBLIC_DEFAULT_CURRENCY,
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
  SANITY_PROJECT_ID: process.env.SANITY_PROJECT_ID,
  SANITY_DATASET: process.env.SANITY_DATASET,
  SANITY_API_VERSION: process.env.SANITY_API_VERSION,
  SANITY_WEBHOOK_SECRET: process.env.SANITY_WEBHOOK_SECRET,
  UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  FORM_HONEYPOT_PEPPER: process.env.FORM_HONEYPOT_PEPPER,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
  TRUSTED_PROXY: process.env.TRUSTED_PROXY,
  REVALIDATE_SECRET: process.env.REVALIDATE_SECRET,
  // An EMPTY value is morally unset: `INDEXNOW_KEY=` in a .env file, or an empty platform
  // variable, must boot exactly like an absent one (§5 AC 5) rather than fail the regex.
  INDEXNOW_KEY:
    process.env.INDEXNOW_KEY === undefined || process.env.INDEXNOW_KEY === ''
      ? undefined
      : process.env.INDEXNOW_KEY,
  NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
  SENTRY_INGEST_HOST: process.env.SENTRY_INGEST_HOST,
  // VERCEL_GIT_COMMIT_SHA and GITHUB_SHA are platform-injected: read as fallbacks here,
  // never declared, never in .env.example.
  BUILD_SHA: process.env.BUILD_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA,
});
