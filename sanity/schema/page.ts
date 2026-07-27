import { defineArrayMember, defineField, defineType } from '@sanity/types';

/**
 * PAGE — a marketing / editorial page (About, Care, Shipping, …). Phase 12A §2.1.
 *
 * DM-10 (canon §7.x): words, hero art direction and structure only. No price, stock,
 * availability, customer, order or permission — a field like that fails the CI gate
 * (`scripts/assert-dm-10.ts`) before it can ship.
 */

/**
 * The closed `care` Tag vocabulary — AMENDMENT-02 §3's painting values VERBATIM, which
 * outrank the retired canon §4.2 wool list (the amendment is authoritative on catalogue
 * taxonomy; the seeded Tag table, `core/catalog/care-copy.ts` and the `/shop?care=` facet all
 * carry these five, and a PDP resolves `care:{slug}` → `/pages/care#{slug}` with no mapping —
 * PRD §5.1.26). Phase 12A shipped the wool list here before anything consumed it; 12E, the
 * first consumer, corrected it (flagged). `not-suitable-under-3` stays WITHDRAWN as a
 * hand-set tag (canon §4.5) — deliberately NOT one of these five.
 */
export const CARE_ANCHORS = [
  'keep-out-of-direct-sun',
  'dust-gently',
  'avoid-damp-walls',
  'frame-under-glass',
  'roll-do-not-fold',
] as const;

export type CareAnchor = (typeof CARE_ANCHORS)[number];

export const isCareAnchor = (value: unknown): value is CareAnchor =>
  typeof value === 'string' && (CARE_ANCHORS as readonly string[]).includes(value);

export const page = defineType({
  name: 'PAGE',
  title: 'Page',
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
    // A Cloudinary public id (string), not a Sanity image asset — the media adapter owns URLs.
    defineField({ name: 'heroMediaId', title: 'Hero (Cloudinary public id)', type: 'string' }),
    // Every image has real, human-written alt text (canon §6.5).
    defineField({
      name: 'heroAltText',
      title: 'Hero alt text',
      type: 'string',
      validation: (rule) => rule.required().min(1),
    }),
    defineField({ name: 'seoTitle', title: 'SEO title', type: 'string' }),
    defineField({ name: 'seoDescription', title: 'SEO description', type: 'text' }),
    defineField({ name: 'robots', title: 'Robots directive', type: 'string' }),
    defineField({ name: 'publishedAt', title: 'Published at', type: 'datetime' }),

    // studioProfile — the ONE object field phase 14d adds (§12.2.1's Artisan Profile block
    // list; the single Sanity schema change permitted anywhere in phase 14). Words and
    // Cloudinary media ids ONLY (DM-10): a portrait, a signature, process stills, the year she
    // began, her one sentence, press links and a "what I will not do" list. NO price, stock,
    // availability or count — those are Postgres (the numbers strip reads the DB, not this).
    // Optional throughout: a PAGE without it is a normal page; only PAGE:studio carries it.
    defineField({
      name: 'studioProfile',
      title: 'Studio profile (Artisan story)',
      type: 'object',
      fields: [
        // The portrait: a Cloudinary public id, NOT a Sanity asset (the media adapter owns URLs).
        defineField({
          name: 'portraitMediaId',
          title: 'Portrait (Cloudinary public id)',
          type: 'string',
        }),
        // Human-written; describes the person and the setting, never her name alone (NN-03, AC-ART-03).
        defineField({ name: 'portraitAltText', title: 'Portrait alt text', type: 'string' }),
        // A checkable year (NN-10) — the numbers strip derives "years practising" from it.
        defineField({
          name: 'practisingSinceYear',
          title: 'Practising since (year)',
          type: 'number',
        }),
        // ≤ 30 words — the line the PDP maker module reuses.
        defineField({ name: 'oneSentence', title: 'Her one sentence', type: 'text' }),
        // 3–6 process stills, each captioned as a step.
        defineField({
          name: 'processStills',
          title: 'Process stills (the hands)',
          type: 'array',
          of: [
            defineArrayMember({
              type: 'object',
              name: 'processStill',
              fields: [
                defineField({ name: 'mediaId', title: 'Cloudinary public id', type: 'string' }),
                defineField({ name: 'altText', title: 'Alt text', type: 'string' }),
                defineField({ name: 'caption', title: 'Caption (the step)', type: 'string' }),
              ],
            }),
          ],
        }),
        defineField({
          name: 'signatureMediaId',
          title: 'Signature (Cloudinary public id)',
          type: 'string',
        }),
        // Press / elsewhere-on-the-web — feeds the Person JSON-LD `sameAs` (E-1).
        defineField({
          name: 'pressLinks',
          title: 'Press links',
          type: 'array',
          of: [
            defineArrayMember({
              type: 'object',
              name: 'pressLink',
              fields: [
                defineField({ name: 'label', title: 'Label', type: 'string' }),
                defineField({ name: 'url', title: 'URL', type: 'url' }),
              ],
            }),
          ],
        }),
        // "What I will not do" — honest disclosure, plain sentences.
        defineField({
          name: 'willNotDo',
          title: 'What I will not do',
          type: 'array',
          of: [defineArrayMember({ type: 'string' })],
        }),
      ],
    }),

    // faqGroups[] → { groupKey, questions[] { questionId, question, answer } }.
    // Deliberately deep (document → object → array → object) — the DM-10 gate must recurse
    // this far, and the §6 test proves a banned field nested here is still caught.
    defineField({
      name: 'faqGroups',
      title: 'FAQ groups',
      type: 'array',
      of: [
        defineArrayMember({
          type: 'object',
          name: 'faqGroup',
          fields: [
            defineField({ name: 'groupKey', title: 'Group key', type: 'string' }),
            defineField({
              name: 'questions',
              title: 'Questions',
              type: 'array',
              of: [
                defineArrayMember({
                  type: 'object',
                  name: 'faqItem',
                  fields: [
                    defineField({ name: 'questionId', title: 'Question id', type: 'string' }),
                    defineField({ name: 'question', title: 'Question', type: 'string' }),
                    defineField({
                      name: 'answer',
                      title: 'Answer',
                      type: 'array',
                      of: [
                        defineArrayMember({ type: 'block' }),
                        defineArrayMember({ type: 'imageBlock' }),
                        defineArrayMember({ type: 'productBlock' }),
                        defineArrayMember({ type: 'pullQuote' }),
                      ],
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    }),

    // careSections[] → { anchor, heading, body }. `anchor` is one of the five closed
    // `care` Tag values (canon §4.2), validated against the hard-coded `as const` list.
    defineField({
      name: 'careSections',
      title: 'Care sections',
      type: 'array',
      of: [
        defineArrayMember({
          type: 'object',
          name: 'careSection',
          fields: [
            defineField({
              name: 'anchor',
              title: 'Care anchor',
              type: 'string',
              options: { list: [...CARE_ANCHORS] },
              validation: (rule) =>
                rule
                  .required()
                  .custom((value) =>
                    isCareAnchor(value) ? true : 'Must be one of the five closed care anchors',
                  ),
            }),
            defineField({ name: 'heading', title: 'Heading', type: 'string' }),
            defineField({ name: 'body', title: 'Body', type: 'text' }),
          ],
        }),
      ],
    }),
  ],
});
