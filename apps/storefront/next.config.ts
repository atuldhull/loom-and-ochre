import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // core/ and ui/ ship raw TypeScript through their `exports` maps — there is no build step for
  // either (canon §8: the domain is framework-free source, not a compiled artefact; the design
  // system is source too, because the admin origin consumes the same files).
  transpilePackages: [
    '@repo/core',
    '@repo/ui',
    '@repo/db',
    '@repo/env',
    '@repo/adapter-cloudinary',
    '@repo/adapter-sanity',
    '@repo/adapter-upstash',
  ],
  reactStrictMode: true,
  // §19.8.3 / §19.6.7: no `X-Powered-By` fingerprint on any response (the console already sets this;
  // phase 49A brings the storefront in line). Free reconnaissance, removed.
  poweredByHeader: false,
  // Phase 15a / SEO-02: Next's own trailing-slash redirect is a 308 and it fires BEFORE the
  // proxy, which would make `http://apex/Shop/Paintings/?page=1` a CHAIN — 308 for the slash,
  // then 301 for the host, case and params. CN-3 and RD-2 exist to prevent exactly that, and a
  // 308 is not the 301 §17.1 requires. Handing the slash to `core/seo/params.ts` folds it into
  // the same single 301 as everything else.
  skipTrailingSlashRedirect: true,
  // ADR-01: React Compiler on. Needs babel-plugin-react-compiler as a devDependency.
  reactCompiler: true,
};

export default nextConfig;
