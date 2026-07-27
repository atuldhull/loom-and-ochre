import type { FaqGroup, PortableText } from '../content/types';
import type { JsonLdNode } from './types';

/**
 * core/seo/faq-jsonld — the `FAQPage` structured-data builder (phase 12E §2.4).
 *
 * ONE source: the builder consumes the SAME `Page.faqGroups[]` the visible accordion renders,
 * so the structured data and the on-page text can never disagree — change the Sanity document
 * and both change together (AC 3). Framework-free and pure, like every `core/seo` builder.
 *
 * Google's FAQPage guidance wants the full answer text in `acceptedAnswer.text`; our answers
 * are Portable Text, so they are flattened to plain sentences here (links become their link
 * text — the visible page keeps the `<a>`, the machine gets the words).
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Flatten Portable Text to plain sentences: the text of every span of every standard `block`,
 * blocks joined with a single space. Custom blocks (imageBlock / productBlock / pullQuote)
 * contribute nothing — an FAQ answer is prose (≤ 80 words, §2.2), and a picture is not an
 * answer a crawler can read aloud.
 */
export function portableTextToPlainText(blocks: PortableText): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (!isRecord(block) || block['_type'] !== 'block') continue;
    const children = Array.isArray(block['children']) ? block['children'] : [];
    const text = children
      .map((span) => (isRecord(span) && typeof span['text'] === 'string' ? span['text'] : ''))
      .join('');
    if (text.trim() !== '') parts.push(text.trim());
  }
  return parts.join(' ');
}

/**
 * The `FAQPage` node for `/pages/faq`. Groups flatten in visible order; an item with no
 * question or an empty answer is SKIPPED (never an empty `Question` node — invalid markup is
 * worse than fewer entries). The caller merges this node into the page's single `@graph`
 * beside the `BreadcrumbList`.
 */
export function buildFaqPageJsonLd(groups: readonly FaqGroup[], pageUrl: string): JsonLdNode {
  const mainEntity: JsonLdNode[] = [];
  for (const group of groups) {
    for (const item of group.questions) {
      const question = item.question?.trim() ?? '';
      const answer = portableTextToPlainText(item.answer);
      if (question === '' || answer === '') continue;
      mainEntity.push({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      });
    }
  }
  return { '@type': 'FAQPage', '@id': `${pageUrl}#faq`, mainEntity };
}
