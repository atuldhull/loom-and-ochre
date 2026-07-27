import { defineArrayMember, defineField, defineType } from '@sanity/types';

/**
 * HOME_MODULE — one configurable band of the homepage. One instance per `moduleType`
 * (phase 12A §2.1). Words, art direction and sequence position only (DM-10).
 */

/**
 * The locked module allowlist — these eleven values, spelled exactly, in this order.
 * Phase 13 builds `core/content/home-modules.ts` from them and will not tolerate a
 * variant spelling. This list is closed (canon §8.2 #40); nothing is added without a
 * canon change.
 */
export const MODULE_TYPES = [
  'HERO',
  'FEATURED_COLLECTION',
  'NEW_ARRIVALS',
  'ONE_OF_ONE',
  'MAKER',
  'PROCESS',
  'CATEGORY_TILES',
  'TESTIMONIALS',
  'JOURNAL',
  'INSTAGRAM',
  'NEWSLETTER',
] as const;

export type ModuleType = (typeof MODULE_TYPES)[number];

export const isModuleType = (value: unknown): value is ModuleType =>
  typeof value === 'string' && (MODULE_TYPES as readonly string[]).includes(value);

export const homeModule = defineType({
  name: 'HOME_MODULE',
  title: 'Home module',
  type: 'document',
  fields: [
    defineField({
      name: 'moduleType',
      title: 'Module type',
      type: 'string',
      options: { list: [...MODULE_TYPES] },
      validation: (rule) =>
        rule
          .required()
          .custom((value) =>
            isModuleType(value) ? true : 'Must be one of the eleven locked module types',
          ),
    }),
    // `order` is a SEQUENCE POSITION (homonym-exempt in the DM-10 gate), never the Order entity.
    defineField({
      name: 'order',
      title: 'Order (sequence position)',
      type: 'number',
      validation: (rule) => rule.required().integer().min(0),
    }),
    defineField({
      name: 'isHidden',
      title: 'Hidden',
      type: 'boolean',
    }),
    defineField({ name: 'heading', title: 'Heading', type: 'string' }),
    defineField({
      name: 'bodyPortableText',
      title: 'Body',
      type: 'array',
      of: [
        defineArrayMember({ type: 'block' }),
        defineArrayMember({ type: 'imageBlock' }),
        defineArrayMember({ type: 'productBlock' }),
        defineArrayMember({ type: 'pullQuote' }),
      ],
    }),
    defineField({ name: 'heroMediaId', title: 'Hero (Cloudinary public id)', type: 'string' }),
    defineField({
      name: 'heroAltText',
      title: 'Hero alt text',
      type: 'string',
      validation: (rule) => rule.required().min(1),
    }),
    // Our Postgres uuids, as plain strings (DM-10).
    defineField({
      name: 'relatedProductIds',
      title: 'Related product ids (our uuids)',
      type: 'array',
      of: [defineArrayMember({ type: 'string' })],
    }),
  ],
});
