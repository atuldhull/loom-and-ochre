import { originOf } from './params';

/**
 * core/seo/robots — the robots.txt content, as data (phase 15a §2.3; PRD §17.4.1, §17.4.2,
 * SEO-04, SEO-08, SEO-09).
 *
 * One robots.txt per origin, generated from this single config and never a static file an
 * engineer edits. Framework-free: the serialiser takes the site URL as an argument.
 */

/**
 * §17.4.1's `Disallow` list, verbatim — cart, checkout, account, guest order links, wishlist,
 * internal search and the API. **Nothing else, and no eighth.**
 *
 * Five of these seven paths do not exist yet. They are disallowed anyway, because robots.txt
 * describes the URL SPACE, not the current build — and naming a planned path here is the exact
 * opposite of linking to it (the dead-link gate's own reasoning, phase 14g §3.2).
 *
 * NOT disallowed, deliberately: the facet parameter space (Google cannot see a `noindex` on a
 * URL it may not fetch — SEO-04, the classic ecommerce own-goal), and CSS, JS, fonts, images
 * and `/_next/` (blocking them breaks rendering and is an instant ranking loss).
 */
export const PUBLIC_ROBOTS: readonly string[] = [
  '/cart',
  '/checkout',
  '/account',
  '/orders/',
  '/wishlist',
  '/search',
  '/api/',
];

export type AiCrawler = { readonly userAgent: string; readonly allow: boolean };

/**
 * §17.4.2, decided with its reasoning. `CCBot` and `Bytespider` are disallowed; every other
 * listed agent is allowed — including `GPTBot`, `Google-Extended` and `meta-externalagent`,
 * which are `[ASSUMPTION] Allow` in the PRD and STAY ALLOWED until someone changes the PRD.
 *
 * Blocking `Google-Extended` does NOT remove us from AI Overviews (those are built on the
 * ordinary Search index via Googlebot); it only costs grounding. Blocking `OAI-SearchBot`
 * removes us from ChatGPT shopping results. Both would be self-harm.
 */
export const AI_CRAWLERS: readonly AiCrawler[] = [
  { userAgent: 'Googlebot', allow: true },
  { userAgent: 'Google-Extended', allow: true },
  { userAgent: 'Bingbot', allow: true },
  { userAgent: 'OAI-SearchBot', allow: true },
  { userAgent: 'ChatGPT-User', allow: true },
  { userAgent: 'GPTBot', allow: true },
  { userAgent: 'PerplexityBot', allow: true },
  { userAgent: 'ClaudeBot', allow: true },
  { userAgent: 'Applebot', allow: true },
  { userAgent: 'Applebot-Extended', allow: true },
  { userAgent: 'meta-externalagent', allow: true },
  { userAgent: 'CCBot', allow: false },
  { userAgent: 'Bytespider', allow: false },
];

/**
 * SEO-09: the admin origin's own robots.txt. DATA ONLY here — `app/(admin)/` does not exist
 * until phase 30 (BO-2).
 *
 * SEO-09: the route + the X-Robots-Tag header are wired in phase 30 (the admin origin).
 */
export const ADMIN_ROBOTS_TXT = 'User-agent: *\nDisallow: /';

/**
 * The serialiser. The `Sitemap:` line names `/sitemap.xml`, which sub-phase 15b builds — a
 * robots.txt may name a URL that is one sub-phase away; that is correct and intentional.
 */
export function buildRobotsTxt(args: { readonly siteUrl: string }): string {
  const origin = originOf(args.siteUrl).origin;
  const blocks: string[] = [];

  blocks.push(['User-agent: *', ...PUBLIC_ROBOTS.map((path) => `Disallow: ${path}`)].join('\n'));

  // THE TRAP THIS AVOIDS: a crawler obeys exactly ONE group — the most specific one that names
  // it — and groups are never merged. Giving Googlebot its own `User-agent: Googlebot` /
  // `Allow: /` group would therefore EXEMPT it from the seven Disallows above, opening /cart,
  // /checkout, /account and /orders/ to the one crawler that matters most. So the allowed
  // agents of §17.4.2 get no group at all: allowed IS the default, and they inherit `*`. The
  // decision is still recorded here, in the file itself, because it is a values call the owner
  // may revisit (GPTBot, Google-Extended and meta-externalagent are [ASSUMPTION] Allow).
  blocks.push(
    [
      '# AI and LLM crawlers (PRD 17.4.2). Every agent below is allowed on purpose and',
      '# inherits the rules above; a group of its own would exempt it from them.',
      ...AI_CRAWLERS.filter((crawler) => crawler.allow).map(
        (crawler) => `# Allowed: ${crawler.userAgent}`,
      ),
    ].join('\n'),
  );

  for (const crawler of AI_CRAWLERS.filter((entry) => !entry.allow)) {
    blocks.push([`User-agent: ${crawler.userAgent}`, 'Disallow: /'].join('\n'));
  }

  blocks.push(`Sitemap: ${origin}/sitemap.xml`);
  return `${blocks.join('\n\n')}\n`;
}
