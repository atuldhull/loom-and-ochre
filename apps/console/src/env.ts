// dotenv must load before the schema parses, exactly as `@repo/env` does it for the storefront:
// `next build`/`next start` run with the CWD at `apps/console`, and the repository keeps ONE
// `.env` at the root. The path is found by walking up to the workspace marker because
// `import.meta.url` is NOT bundler-safe (repo-state trap 4). dotenv never overwrites a variable
// that is already set, so Next's own env loading and this one cannot fight; on Vercel and in CI
// there is no `.env` and dotenv is a quiet no-op.
import { config as loadDotenv } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/**
 * THE ONLY `process.env` READ IN THIS APP — and a SECOND, INDEPENDENT env parse (phase 30a
 * §1.1 E). It does not import `@repo/env` and it never will.
 *
 * `_context.md` §8 says "one env schema". That means **one parse per deployable, not one per
 * monorepo**: the storefront imports `@repo/env`, so adding `ADMIN_GOOGLE_SUBJECT_ALLOWLIST`
 * to it would put an admin variable name into the public module graph — which is precisely
 * what `SEC-212` forbids and what phase 30c's CI assertion looks for. Two deployables, two
 * origins, two builds, two env schemas.
 *
 * **No name below is ever `NEXT_PUBLIC_*`.** The one that used to be — the shop name — became an
 * owner-editable `Setting` in phase 34g (NN-07); a brand baked into the client bundle at build time
 * is un-editable, which is exactly the property 34g removed. Every value here is server-only.
 */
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
 * `ADMIN_GOOGLE_SUBJECT_ALLOWLIST` is a comma-separated list of Google `sub` ids (`SEC-210`).
 * It is parsed into a frozen array here so that phase 30b's gate reads a list, never a string
 * it has to split for itself in the middle of an authorisation decision.
 *
 * **It has NO DEFAULT, deliberately.** A default allowlist is a backdoor with a friendly name:
 * whatever value shipped as the fallback would be an account that can sign in to production.
 * The app refuses to boot without it, exactly as the storefront refuses to boot without
 * `FORM_HONEYPOT_PEPPER`. A local machine and CI supply an obviously-fake placeholder.
 *
 * `SEC-211`: this is a list of specific subject ids. It is NEVER a domain check.
 * `SEC-212`: it is a deploy-time value. There is no UI for it, in this phase or any other.
 */
const GoogleSubjectAllowlist = z
  .string()
  .transform((raw) => raw.split(',').map((entry) => entry.trim()))
  .pipe(z.array(z.string().min(1)).min(1))
  .transform((entries) => Object.freeze(entries));

/**
 * `ADMIN_ORIGIN` is an absolute HTTPS URL in every deployed environment (`SEC-214` matches the
 * OAuth `redirect_uri` against it exactly). A laptop has no certificate, so loopback over HTTP
 * is the one permitted exception — named explicitly rather than left to a `NODE_ENV` check,
 * because a rule you can read is a rule you can audit.
 */
const AdminOrigin = z
  .url()
  .refine(
    (value) =>
      value.startsWith('https://') ||
      value.startsWith('http://127.0.0.1') ||
      value.startsWith('http://localhost'),
    { message: 'ADMIN_ORIGIN must be https, or http on loopback for local development' },
  );

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  // --- Identity (SEC-210 … SEC-214). Declared here, read by NOTHING in phase 30a. -----------
  // Declaring the whole admin surface once is why phases 30b, 30d and 30e touch no env file.
  ADMIN_GOOGLE_SUBJECT_ALLOWLIST: GoogleSubjectAllowlist,
  // The OAuth client. Honest UNCONFIGURED defaults, the same posture the storefront takes with
  // Sanity/Resend: until a real Google project exists, phase 30e's OIDC start must REFUSE
  // rather than pretend. A refusal on the console origin is, per SEC-204, still a generic 404.
  GOOGLE_CLIENT_ID: z.string().min(1).default('unconfigured'),
  GOOGLE_CLIENT_SECRET: z.string().min(1).default('unconfigured'),
  ADMIN_ORIGIN: AdminOrigin.default('http://localhost:3001'),

  // --- Sessions (SEC-230 / SEC-ADM-03): 8 h absolute, 60 min idle. Phase 30d consumes these.
  ADMIN_SESSION_TTL_MINUTES: z.coerce.number().int().positive().default(480),
  ADMIN_SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(60),
  // SEC-231 / SEC-ADM-07: how long a passkey step-up stays fresh, PER ACTION CLASS. Phase 31's
  // gate takes it as a parameter and never reads it — `evaluateAdminAction` is pure.
  // `.nonnegative()`, not `.positive()`: 0 is a legitimate, if drastic, "assert every time".
  ADMIN_STEPUP_TTL_MINUTES: z.coerce.number().int().nonnegative().default(15),

  // --- WebAuthn (SEC-215 … SEC-218). Phase 31b–31d consume these; 31a only declares them. ----
  // The Relying Party id is a registrable domain suffix of the origin — `admin.example.com` or
  // `example.com`, never a URL and never a path. A passkey is bound to it forever: change this
  // and every enrolled passkey stops working, which is why it is deploy-time config and not a
  // Setting. On a laptop the origin is loopback, so the RP id is `localhost`.
  WEBAUTHN_RP_ID: z.string().min(1).default('localhost'),
  // The exact origin the browser will report, scheme included. It must MATCH `ADMIN_ORIGIN`;
  // it is a separate name because the WebAuthn ceremony compares against it verbatim and a
  // silent divergence must be visible in configuration rather than inferred at 2am.
  WEBAUTHN_RP_ORIGIN: AdminOrigin.default('http://localhost:3001'),

  // The pepper behind every `AdminRecoveryCode.codeHash` (canon #43). REQUIRED, no default, for
  // the same reason AUTH_SECRET has none: the pepper is the half of the KDF input that is NOT
  // in the database, so a stolen dump alone cannot be attacked offline — and a pepper with a
  // fallback is a pepper that IS the fallback in production. Rotating it invalidates every
  // outstanding recovery code, which is a deliberate, documented consequence.
  RECOVERY_CODE_PEPPER: z.string().min(32),

  // The signing secret behind the admin session cookie. REQUIRED, no default, for the same
  // reason the allowlist has none: a secret with a fallback is a secret nobody notices is
  // missing, and in production that fallback would BE the secret.
  AUTH_SECRET: z.string().min(32),

  // --- Storage. Postgres is the system of record; Redis is the fast path only. --------------
  DATABASE_URL: z.url(),
  DATABASE_URL_UNPOOLED: z.url(),
  // SEC-238: the sign-in limiter fails CLOSED. On the UNCONFIGURED default there is no Redis,
  // so phase 30e's limiter falls back to Postgres and, failing that, denies. Never allows.
  UPSTASH_REDIS_REST_URL: z.string().min(1).default('unconfigured'),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1).default('unconfigured'),

  // Phase 34g / NN-07: the shop name was a brand NEXT_PUBLIC_* env var here too, until 34g moved it
  // into an owner-editable `Setting` row (`Setting.brandName`). The Console reads it on the server
  // through `db/repositories/settings`. This app now has NO NEXT_PUBLIC_* at all — see the header.

  // Phase 33b (canon §7.26, NN-07): the price-guard swing threshold, as a percent. This is the
  // DEFAULT that RE-SEEDS the `Setting.priceGuardSwingPercent` row when it is absent (a fresh DB,
  // or someone deleted it); the guard reads the `Setting` ROW at request time (a tunable the owner
  // edits lives in `Setting`, never an env var alone). Validated 1..100 HERE, at boot, so a build
  // configured with a swing of `0` or `1000` — a guard switched off — refuses to start, loudly.
  PRICE_GUARD_SWING_PERCENT: z.coerce.number().int().min(1).max(100).default(50),

  // Phase 33d/33e — the alert channels' addresses. The DEV sink (33d) needs none of these; the
  // real Resend/Better Stack channels (33e) do. Optional here so the app boots on the dev sink; 33e
  // validates they are present before it dispatches on the real channels. `ADMIN_ALERT_EMAIL` MUST
  // be a DIFFERENT provider from the admin Google account (RISK-01 / AL-05) — an operational rule.
  ADMIN_ALERT_EMAIL: z.string().min(1).default('unconfigured'),
  RESEND_ALERTS_FROM: z.string().min(1).default('unconfigured'),
  ADMIN_ALERT_PHONE: z.string().min(1).default('unconfigured'),
  // The two vendor CREDENTIALS the 33e channels need. Named per deployable (the console's own parse,
  // never `@repo/env`), reusing the SAME root-`.env` key `RESEND_API_KEY` the storefront reads.
  // Optional, honest UNCONFIGURED defaults: the channel resolver (`server/alert-channels`) checks
  // `isAlertEmailConfigured`/`isPhoneEscalationConfigured` and falls back to the DEV SINK when either
  // is absent, so the app boots and dispatches on the dev sink until a real account exists.
  RESEND_API_KEY: z.string().min(1).default('unconfigured'),
  BETTER_STACK_ALERT_TOKEN: z.string().min(1).default('unconfigured'),

  // Phase 33g — how long the one credential-bearing alert link (the "Lock the studio" token,
  // SEC-241) stays valid. **[ASSUMPTION]** canon says only "short-lived": 5 minutes is useless (she
  // reads the email hours later), forever is a liability; 24 hours is the boring reversible choice.
  // Validated 1..168 (a week) so a build configured with 0 (dead link) or a year refuses to start.
  ADMIN_LOCK_LINK_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),

  // Phase 35e — the DAM. `CLOUDINARY_CLOUD_NAME` is the SAME name the storefront's `@repo/env`
  // parses (07c); the API key/secret are NEW and CONSOLE-ONLY (SEC-212) — the signing route is the
  // only reader, and the secret is the half of the upload signature that never leaves the server
  // (§6.4). All three carry the honest `unconfigured` default the whole build uses for a vendor with
  // no account yet: while any is `unconfigured` the signing route treats Cloudinary as DEGRADED and
  // refuses `media.write` with a NAMED error (never a 500), while the editor keeps saving words
  // (`catalogue.write` is untouched). None is ever `NEXT_PUBLIC_*` — a secret named that is a leak.
  CLOUDINARY_CLOUD_NAME: z.string().min(1).default('unconfigured'),
  CLOUDINARY_API_KEY: z.string().min(1).default('unconfigured'),
  CLOUDINARY_API_SECRET: z.string().min(1).default('unconfigured'),
});

export type ConsoleEnv = z.infer<typeof EnvSchema>;

/**
 * Is the dev-only `_dev/console-form` harness enabled? (phase 34d §2.5, AC-6.)
 *
 * Gated on NODE_ENV, read at RUNTIME — and it MUST be a runtime read. `next build` ALWAYS inlines
 * the member expression `process.env.NODE_ENV` to the literal `"production"` (Turbopack's define),
 * whatever NODE_ENV the build ran under, so the parsed `env.NODE_ENV` is `'production'` in every
 * build and a build-time gate could never be reachable under `next start`. `next dev` is not an
 * escape hatch either — the admin origin's `script-src 'none'` CSP blocks Next's un-nonced dev
 * scripts, so the shell never hydrates under a dev server.
 *
 * Reading through `globalThis.process.env` is a genuine runtime lookup the bundler does NOT rewrite
 * (its NODE_ENV define is rooted at the identifier `process`, not `globalThis.process`), so the gate
 * reflects the SERVER's NODE_ENV: `production` ⇒ off (AC-6, and what ships), anything else ⇒ on
 * (dev, and the e2e's `NODE_ENV=test` production server). This lives in `env.ts`, the one sanctioned
 * env reader (canon §8), so the boundary still holds.
 */
export function isConsoleFormHarnessEnabled(): boolean {
  const runtimeEnv = globalThis.process.env as Record<string, string | undefined>;
  return runtimeEnv.NODE_ENV !== 'production';
}

export const env: ConsoleEnv = EnvSchema.parse({
  NODE_ENV: process.env.NODE_ENV,
  ADMIN_GOOGLE_SUBJECT_ALLOWLIST: process.env.ADMIN_GOOGLE_SUBJECT_ALLOWLIST,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  ADMIN_ORIGIN: process.env.ADMIN_ORIGIN,
  ADMIN_SESSION_TTL_MINUTES: process.env.ADMIN_SESSION_TTL_MINUTES,
  ADMIN_SESSION_IDLE_MINUTES: process.env.ADMIN_SESSION_IDLE_MINUTES,
  ADMIN_STEPUP_TTL_MINUTES: process.env.ADMIN_STEPUP_TTL_MINUTES,
  WEBAUTHN_RP_ID: process.env.WEBAUTHN_RP_ID,
  WEBAUTHN_RP_ORIGIN: process.env.WEBAUTHN_RP_ORIGIN,
  RECOVERY_CODE_PEPPER: process.env.RECOVERY_CODE_PEPPER,
  AUTH_SECRET: process.env.AUTH_SECRET,
  DATABASE_URL: process.env.DATABASE_URL,
  DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
  UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  PRICE_GUARD_SWING_PERCENT: process.env.PRICE_GUARD_SWING_PERCENT,
  ADMIN_ALERT_EMAIL: process.env.ADMIN_ALERT_EMAIL,
  RESEND_ALERTS_FROM: process.env.RESEND_ALERTS_FROM,
  ADMIN_ALERT_PHONE: process.env.ADMIN_ALERT_PHONE,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  BETTER_STACK_ALERT_TOKEN: process.env.BETTER_STACK_ALERT_TOKEN,
  ADMIN_LOCK_LINK_TTL_HOURS: process.env.ADMIN_LOCK_LINK_TTL_HOURS,
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
});
