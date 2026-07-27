import { defineField, defineType } from '@sanity/types';

/**
 * The closed set of Portable Text custom blocks (phase 12A §2.1).
 *
 * DM-10: these blocks carry WORDS and art direction only — never a price, a title we
 * could drift from the catalogue, an availability type or a stock level. `productBlock`
 * holds our Postgres `productId` and NOTHING ELSE: the storefront hydrates the live
 * price, title and availability from Postgres at render time, so Sanity can never
 * contradict the catalogue (canon DM-10).
 *
 * These are registered as top-level object types in `index.ts` and referenced by name
 * (`{ type: 'imageBlock' }` …) from the document schemas, so the four document files
 * import from `sanity`/`@sanity/*` only (phase 12A §4.5).
 */

export const imageBlock = defineType({
  name: 'imageBlock',
  title: 'Image',
  type: 'object',
  fields: [
    // A Cloudinary public id — the media adapter (phase 8a) resolves it to a URL.
    defineField({
      name: 'mediaId',
      title: 'Cloudinary public id',
      type: 'string',
      validation: (rule) => rule.required(),
    }),
    // Every image has real, human-written alt text (canon §6.5). NOT NULL, non-empty.
    defineField({
      name: 'altText',
      title: 'Alt text (what is in the picture)',
      type: 'string',
      validation: (rule) => rule.required().min(1),
    }),
  ],
});

export const productBlock = defineType({
  name: 'productBlock',
  title: 'Product reference',
  type: 'object',
  fields: [
    // DM-10: our Postgres uuid ONLY. No title, no price, no availability — those are
    // read live from the catalogue so the editorial can never go stale on commerce.
    defineField({
      name: 'productId',
      title: 'Product id (our uuid)',
      type: 'string',
      validation: (rule) => rule.required(),
    }),
  ],
});

export const pullQuote = defineType({
  name: 'pullQuote',
  title: 'Pull quote',
  type: 'object',
  fields: [
    defineField({
      name: 'quote',
      title: 'Quote',
      type: 'text',
      validation: (rule) => rule.required().min(1),
    }),
    defineField({
      name: 'attribution',
      title: 'Attribution',
      type: 'string',
    }),
  ],
});
