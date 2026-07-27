import type { NextConfig } from 'next';

/**
 * The second app, the second Vercel project (`SEC-201`, `SEC-220`, canon §7.16).
 *
 * This build shares a repository with the storefront and NOTHING ELSE: no shared bundle, no
 * shared cookie jar, no shared CSP, no shared env parse. `apps/console/src/env.ts` is its own
 * Zod schema and the app's only read of the raw environment — it deliberately does NOT import
 * `@repo/env`, because the storefront imports that module and an admin variable name landing in
 * the public module graph is exactly what `SEC-212` forbids.
 *
 * Phase 30a §1.1 C: `_context.md` §8's `app/(admin)/` sketch predates the two-project split.
 * The admin surface is this workspace package, not a route group inside the storefront.
 */
const nextConfig: NextConfig = {
  // core/ and db/ ship raw TypeScript through their `exports` maps — there is no build step for
  // either, so the consuming app transpiles them. Declared now because phase 30b's `AdminUser`
  // reads land here; nothing in 30a imports them yet.
  // `@repo/ui` joins the transpile list for the ONE origin-agnostic module the console imports from
  // it (phase 49A: `@repo/ui/security`, the Trusted Types bootstrap). The subpath import pulls only
  // that file — no storefront component reaches the admin bundle (SEC-207; the admin bundle scan
  // asserts it).
  transpilePackages: [
    '@repo/adapter-cloudinary',
    '@repo/adapter-upstash',
    '@repo/core',
    '@repo/db',
    '@repo/ui',
  ],
  reactStrictMode: true,
  // SEC-205: the admin origin is never indexed. `X-Robots-Tag` is set on every response in
  // `src/proxy.ts`; this only stops Next from ever emitting an `X-Powered-By` fingerprint.
  poweredByHeader: false,
};

export default nextConfig;
