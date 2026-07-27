import { defineArrayMember, defineField, defineType } from '@sanity/types';

/**
 * COLLECTION_EDITORIAL — the editorial layer for a Collection, keyed by our `collectionId`
 * (canon §8.2 #40, DM-10). Words and art direction only.
 */
export const collectionEditorial = defineType({
  name: 'COLLECTION_EDITORIAL',
  title: 'Collection editorial',
  type: 'document',
  fields: [
    // Our Postgres Collection uuid — the key DM-10 allows Sanity to hold.
    defineField({
      name: 'collectionId',
      title: 'Collection id (our uuid)',
      type: 'string',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'title',
      title: 'Title',
      type: 'string',
      validation: (rule) => rule.required().min(1),
    }),
    defineField({ name: 'heroMediaId', title: 'Hero (Cloudinary public id)', type: 'string' }),
    defineField({
      name: 'heroAltText',
      title: 'Hero alt text',
      type: 'string',
      validation: (rule) => rule.required().min(1),
    }),
    // Validated ≤ 60 words (phase 12A §2.1).
    defineField({
      name: 'intro',
      title: 'Intro (≤ 60 words)',
      type: 'text',
      validation: (rule) =>
        rule.custom((value) => {
          if (typeof value !== 'string' || value.trim() === '') return true;
          const words = value.trim().split(/\s+/).length;
          return words <= 60 ? true : 'Keep the intro to 60 words or fewer';
        }),
    }),
    // Sequence positions (homonym-exempt in the DM-10 gate) — the order of home/editorial
    // modules, never the Order entity.
    defineField({
      name: 'moduleOrder',
      title: 'Module order',
      type: 'array',
      of: [defineArrayMember({ type: 'string' })],
    }),
  ],
});
