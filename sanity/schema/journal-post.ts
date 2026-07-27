import { defineArrayMember, defineField, defineType } from '@sanity/types';

/**
 * JOURNAL_POST — an editorial story (canon calls it JOURNAL_POST; never "blog", phase
 * 12A §4.2). Words and art direction only (DM-10).
 */
export const journalPost = defineType({
  name: 'JOURNAL_POST',
  title: 'Journal post',
  type: 'document',
  fields: [
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      options: { source: 'title' },
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'title',
      title: 'Title',
      type: 'string',
      validation: (rule) => rule.required().min(1),
    }),
    defineField({ name: 'dek', title: 'Dek (standfirst)', type: 'text' }),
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
    defineField({ name: 'publishedAt', title: 'Published at', type: 'datetime' }),
    defineField({ name: 'seoTitle', title: 'SEO title', type: 'string' }),
    defineField({ name: 'seoDescription', title: 'SEO description', type: 'text' }),
    // Our Postgres uuids, as plain strings (DM-10: Sanity references our ids, never joins).
    defineField({
      name: 'relatedProductIds',
      title: 'Related product ids (our uuids)',
      type: 'array',
      of: [defineArrayMember({ type: 'string' })],
    }),
  ],
});
