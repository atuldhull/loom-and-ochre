import 'server-only';

/**
 * adapters/sanity/queries — every GROQ string in the repo (phase 12B §2.2, canon §3).
 *
 * Nothing outside `adapters/sanity/` may hold a GROQ string (§3 "No second fetch path"), and
 * the browser bundle must contain none (AC 6). Each query returns the WHOLE document
 * (`...`) so the DM-10 data guard (`findCommercialKeys`) can see every key a hand-edited or
 * compromised dataset might have added — a projection that only pulled the fields we expect
 * would hide exactly the price-shaped key we exist to reject. `slug` is flattened from
 * Sanity's `slug.current` to the plain string the domain type carries.
 *
 * DM-10: `productBlock` inside the body holds only our `productId`; the live price, title and
 * availability are read from Postgres at render time, never from a CMS field.
 */

export const PAGE_BY_SLUG = `*[_type == "PAGE" && slug.current == $slug][0]{ ..., "slug": slug.current }`;

export const JOURNAL_POST_BY_SLUG = `*[_type == "JOURNAL_POST" && slug.current == $slug][0]{ ..., "slug": slug.current }`;

export const JOURNAL_POSTS = `*[_type == "JOURNAL_POST"] | order(publishedAt desc){ ..., "slug": slug.current }`;

export const COLLECTION_EDITORIAL_BY_ID = `*[_type == "COLLECTION_EDITORIAL" && collectionId == $collectionId][0]`;

export const HOME_MODULES = `*[_type == "HOME_MODULE" && isHidden != true] | order(order asc)`;

/**
 * Phase 15b — the sitemap `lastmod` projections. `_updatedAt` is a Sanity SYSTEM field, so
 * these two are the ONLY queries in the repo that do not return the whole document: there is
 * no user-authored key here for the DM-10 guard to catch, and pulling every PAGE body to read
 * one timestamp would be a needless payload on a crawler-facing route.
 */
export const PAGE_UPDATED_AT = `*[_type == "PAGE"]{ "slug": slug.current, _updatedAt }`;

export const JOURNAL_POST_UPDATED_AT = `*[_type == "JOURNAL_POST"]{ "slug": slug.current, _updatedAt }`;
