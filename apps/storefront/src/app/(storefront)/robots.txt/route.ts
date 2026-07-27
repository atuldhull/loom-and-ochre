import { buildRobotsTxt } from '@repo/core';

import { env } from '../../../env';

/**
 * `GET /robots.txt` — the public origin's crawl directives (phase 15a §2.3; PRD §17.4, SEO-08).
 *
 * Generated from `core/seo/robots.ts`, never a static file an engineer edits, and byte-diffed
 * against a committed fixture in CI. It replaces phase 7D's `app/robots.ts` metadata route:
 * §17.4 needs a `Sitemap:` line and the §17.4.2 crawler policy, and the Next `MetadataRoute`
 * shape cannot express the comment block that records why the allowed agents get no group.
 *
 * The `Sitemap:` URL is built by sub-phase 15b and 404s today. That is correct and intentional
 * — robots.txt may name a URL that is one sub-phase away. Do not "fix" it with a placeholder.
 */
export function GET(): Response {
  return new Response(buildRobotsTxt({ siteUrl: env.NEXT_PUBLIC_SITE_URL }), {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      // A crawl directive that a CDN pins for a day is a directive we cannot correct for a day.
      'cache-control': 'public, max-age=0, must-revalidate',
    },
  });
}
