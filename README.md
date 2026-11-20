# Storefront monorepo

A premium boutique for original paintings, hand-painted in India and sold mainly to buyers in the US. Most of what it sells is
one-of-one — a single physical object, with its own photographs, its own honest flaw and a
Certificate of Authenticity.

This is the M1 build: a browsable, indexable storefront where a customer discovers a piece and
**enquires** about it, plus an owner-operated admin console for managing the catalogue, media and
pricing. Cart, checkout and payments are a later milestone.

## Stack

- **Next.js 16** (App Router, Turbopack) + React + TypeScript (strict).
- **PostgreSQL** via **Drizzle** with plain-SQL migrations.
- **pnpm** workspaces (monorepo).
- **Vitest** (unit + integration) and **Playwright** (e2e).

## Getting started

```bash
pnpm install
pnpm dev            # storefront — http://localhost:3000
pnpm dev:console    # admin origin — http://localhost:3001
```

Node 22 (`.nvmrc`), pnpm 11. Copy `.env.example` to `.env` and fill the **required** values — the
app refuses to boot without them: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `FORM_HONEYPOT_PEPPER`,
`REVALIDATE_SECRET` (storefront) and `AUTH_SECRET`, `RECOVERY_CODE_PEPPER`,
`ADMIN_GOOGLE_SUBJECT_ALLOWLIST` (console). For the local Docker database both URLs are
`postgres://bua:bua@127.0.0.1:55432/bua`. A local Postgres is provided by
`docker compose -f docker-compose.dev.yml up -d`; then `pnpm db:migrate && pnpm db:seed`.

To load the studio's real paintings on top of the seed: `pnpm catalogue:load [photoFolder]`
(see `db/catalogue/`). With `CLOUDINARY_CLOUD_NAME=local` the photographs are served from disk in
development. Run the test suite against a **separate** database (e.g. `bua_test`) — several tests
re-run the seed and would put the demo catalogue back on sale.

The policy pages, home sections and collection intros come from Sanity. Without a Sanity project,
show them locally from the bundled seed text: start the cache stand-in with
`node scripts/redis-rest-shim.mjs`, set `UPSTASH_REDIS_REST_URL=http://127.0.0.1:8790` and
`UPSTASH_REDIS_REST_TOKEN=local-shim` in `.env`, then run `pnpm content:local` (the stand-in is
in-memory, so re-run it after every restart). `content:local` skips the demo journal posts.

For end-to-end tests, install the browser once (it is not in the lockfile):

```bash
pnpm --filter @repo/storefront exec playwright install chromium
```

## Scripts

| Script                              | What it does                                                   |
| ----------------------------------- | -------------------------------------------------------------- |
| `pnpm dev`                          | Storefront dev server on `http://localhost:3000`               |
| `pnpm dev:console`                  | Admin-origin dev server on `http://localhost:3001`             |
| `pnpm build`                        | Production builds of **both** apps                             |
| `pnpm start` / `pnpm start:console` | Serve the storefront / console production build                |
| `pnpm lint`                         | ESLint across every workspace                                  |
| `pnpm typecheck`                    | `tsc --noEmit`, strict, across all TS projects                 |
| `pnpm test`                         | Vitest, once, no watch                                         |
| `pnpm test:e2e`                     | Playwright suite against a dev server                          |
| `pnpm db:migrate` / `pnpm db:seed`  | Apply migrations / seed local data                             |
| `pnpm check`                        | The full gate: typecheck, lint, and the repo's invariant checks|

## Layout

| Path                | What lives there                                              |
| ------------------- | ------------------------------------------------------------- |
| `apps/storefront`   | The public site (`@repo/storefront`)                          |
| `apps/console`      | The owner's admin console — a **separate** deployment         |
| `packages/core`     | The framework-free domain (`@repo/core`)                      |
| `packages/env`      | The storefront's env parse                                    |
| `packages/ui`       | The design system                                             |
| `db/`               | Drizzle schema, SQL migrations, repositories, seed            |
| `adapters/`         | One folder per external vendor                                |
| `tests/`            | Test tree, mirroring the source                               |

Package names are brand-neutral: `@repo/storefront`, `@repo/core`.

## Conventions this repo enforces

### The `core/` boundary

`packages/core` is the domain. It is framework-free: **no React, no Next, no ORM, no HTTP, no
vendor SDK, no `any`**. It has zero runtime dependencies and ships raw TypeScript through its
`exports` map — no build step. A `no-restricted-imports` ESLint rule (scoped to `packages/core/**`)
enforces the boundary, and `tests/lint-boundary.test.ts` asserts the rule actually fires.

Why: the presentation layer is expensive to migrate and the business logic is not — but only if
the business logic never learned the framework's name.

### Environment variables

Every env var is declared and **parsed once, at boot, through a Zod schema**. The app refuses to
start if one is missing or malformed. `process.env` is never read at a call site — a
`no-restricted-properties` lint rule enforces it, with a small allow-list of config files.

Only `NEXT_PUBLIC_*` reaches the browser, and **a secret is never named `NEXT_PUBLIC_*`**. A
tunable the owner might change lives in the `Setting` table, not an env var.

### Two origins, two deployments

The public site and the owner's console are **different deployments of the same repository**. They
share `packages/*` and `db/`; they share no bundle, no cookie jar, no CSP and no environment parse.
The console carries a strict CSP with Trusted Types, `Cache-Control: private, no-store`,
`X-Robots-Tag: noindex`, HSTS, and returns one frozen, script-free 404 for every unknown path so
the admin surface cannot be probed.

**An admin is created by a human, with SQL, and in no other way.** There is no self-registration,
no invite flow, no UI that writes an `AdminUser` row. Signing in requires both an allowlisted Google
account and an active `AdminUser` row; removing either revokes access on the next request.

### Money

Money is an integer in minor units plus a currency — **never a float, never a decimal type, never a
bare number**. Every money field name ends in `Minor`; arithmetic happens only inside the `Money`
type in `core/money`; rounding happens once, at presentment.

```ts
export type Money = { readonly minor: bigint; readonly currency: Currency };
// ₹8,400.00 => money(840000n, 'INR')
```

### Naming

- Entities `PascalCase`; fields and functions `camelCase`; enum values and env vars
  `SCREAMING_SNAKE_CASE`; slugs, files and folders `lower-kebab-case`.
- Server actions read as `domain.verb` — `product.publish`, `media.upload`, `product.updatePrice`.
- Money fields always end in `Minor`; snapshot fields always end in `Snapshot`.

### Commits

Conventional Commits, imperative, scoped by area. One logical change per commit.
