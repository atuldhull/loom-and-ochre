/**
 * `SEC-205` / SEO-09: the admin origin serves `Disallow: /` and nothing else. Two lines, exactly
 * — a crawler must not be able to infer a single path from this file, so there is no `Sitemap:`
 * line, no comment and no per-path rule. The other half of the requirement, `X-Robots-Tag:
 * noindex, nofollow`, is on this and every other response from `src/proxy.ts`.
 *
 * This is 15d's "phase 30 owes SEO-09" item, discharged.
 *
 * It lives here rather than in the route file because a Next `route.ts` may only export the
 * HTTP methods and the segment config; an extra export fails the generated route type check.
 */
export const ADMIN_ROBOTS_TXT = 'User-agent: *\nDisallow: /';
