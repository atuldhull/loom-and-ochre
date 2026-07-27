import { mapPage } from '@repo/adapter-sanity/mapper';
import {
  buildFaqPageJsonLd,
  portableTextToPlainText,
  type FaqGroup,
  type JsonLdNode,
  type JsonLdValue,
} from '@repo/core';
import { pools } from '@repo/db';
import { createSettingsRepository } from '@repo/db/repositories/settings';
import { afterAll, describe, expect, it } from 'vitest';

import { faq } from '../../sanity/seed/pages/faq';
import { returns } from '../../sanity/seed/pages/returns';

/**
 * Phase 12E §6 — `faq-jsonld.test.ts`:
 *
 *  - the `FAQPage` JSON-LD is generated from the SAME `faqGroups[]` the accordion renders —
 *    the seed document is mapped through the REAL 12B boundary (`mapPage`), and changing the
 *    data changes the markup (one source, §2.4);
 *  - it is valid: an FAQPage node whose every entry is a `Question` with a non-empty
 *    `acceptedAnswer.text`; every seeded answer appears in it;
 *  - the §2.2 copy rules hold: six groups in the locked order, every answer ≤ 80 words, the
 *    top three ids present, every answer that quotes a policy links the page that owns it;
 *  - AC 5: the FAQ's return promise ("14 days") agrees with `/pages/returns` AND with the
 *    live `returnWindowDays` Setting — all three read in this one test.
 */

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

const PAGE_URL = 'https://example.test/pages/faq';

// The seed document through the REAL trust boundary — exactly what the template receives.
const page = mapPage(faq);
const groups = page.faqGroups;

/** A typed view over a JsonLdValue that must be a list of nodes (mainEntity). */
function nodesOf(value: JsonLdValue | undefined): readonly JsonLdNode[] {
  if (!Array.isArray(value)) throw new Error('expected an array of JSON-LD nodes');
  const list = value as readonly JsonLdValue[];
  return list.filter(
    (entry): entry is JsonLdNode =>
      typeof entry === 'object' && entry !== null && !Array.isArray(entry),
  );
}

/** A typed view over a JsonLdValue that must be a node (acceptedAnswer). */
function nodeOf(value: JsonLdValue | undefined): JsonLdNode {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected a JSON-LD node');
  }
  // Array.isArray does not narrow away `readonly JsonLdValue[]` (its guard is `any[]`).
  return value as JsonLdNode;
}

function questionNode(jsonLd: JsonLdNode, name: string): JsonLdNode {
  const node = nodesOf(jsonLd['mainEntity']).find((entry) => entry['name'] === name);
  if (node === undefined) throw new Error(`no Question node named "${name}"`);
  return node;
}

describe('the FAQPage JSON-LD and the accordion share one source (12E §2.4)', () => {
  it('given the mapped seed faqGroups, when the builder runs, then every question and every answer is in the node', () => {
    const jsonLd = buildFaqPageJsonLd(groups, PAGE_URL);
    expect(jsonLd['@type']).toBe('FAQPage');
    expect(jsonLd['@id']).toBe(`${PAGE_URL}#faq`);

    const mainEntity = nodesOf(jsonLd['mainEntity']);

    const totalQuestions = groups.reduce((sum, group) => sum + group.questions.length, 0);
    expect(mainEntity).toHaveLength(totalQuestions);

    for (const group of groups) {
      for (const item of group.questions) {
        if (item.question === null) continue;
        const node = questionNode(jsonLd, item.question);
        expect(node['@type']).toBe('Question');
        const answer = nodeOf(node['acceptedAnswer']);
        expect(answer['@type']).toBe('Answer');
        // The EXACT text the visible accordion renders, flattened — one source.
        expect(answer['text']).toBe(portableTextToPlainText(item.answer));
        expect(answer['text']).not.toBe('');
      }
    }
  });

  it('given the data changes, then the markup changes with it — no second copy anywhere', () => {
    const edited: FaqGroup[] = groups.map((group, index) =>
      index === 0
        ? {
            ...group,
            questions: group.questions.map((item, qi) =>
              qi === 0
                ? {
                    ...item,
                    answer: [
                      {
                        _type: 'block',
                        style: 'normal',
                        markDefs: [],
                        children: [{ _type: 'span', text: 'An edited answer.', marks: [] }],
                      },
                    ],
                  }
                : item,
            ),
          }
        : group,
    );
    const before = buildFaqPageJsonLd(groups, PAGE_URL);
    const after = buildFaqPageJsonLd(edited, PAGE_URL);
    expect(JSON.stringify(before)).not.toBe(JSON.stringify(after));
    expect(JSON.stringify(after)).toContain('An edited answer.');
  });

  it('given an item with no question or an empty answer, then it is skipped, never an empty node', () => {
    const withBlank: FaqGroup[] = [
      {
        groupKey: 'Test',
        questions: [
          { questionId: 'blank', question: null, answer: [] },
          { questionId: 'empty-answer', question: 'A question?', answer: [] },
          ...(groups[0]?.questions ?? []),
        ],
      },
    ];
    const jsonLd = buildFaqPageJsonLd(withBlank, PAGE_URL);
    expect(nodesOf(jsonLd['mainEntity'])).toHaveLength(groups[0]?.questions.length ?? 0);
  });
});

describe('the §2.2 copy rules on the seeded document', () => {
  it('given the six groups, then they carry the locked labels in the locked order', () => {
    expect(groups.map((group) => group.groupKey)).toEqual([
      'The pieces',
      'Ordering & delivery',
      'Returns & damage',
      'Commissions',
      'Gifts',
      'The studio',
    ]);
  });

  it('given every answer, then none exceeds 80 words (AC 3)', () => {
    for (const group of groups) {
      for (const item of group.questions) {
        const words = portableTextToPlainText(item.answer)
          .split(/\s+/)
          .filter((word) => word !== '');
        expect(
          words.length,
          `"${item.question ?? ''}" answer is ${String(words.length)} words`,
        ).toBeLessThanOrEqual(80);
      }
    }
  });

  it('given the top three most-asked, then their stable ids exist for the template to expand', () => {
    const ids = groups.flatMap((group) => group.questions.map((item) => item.questionId));
    for (const id of ['is-it-really-one-of-a-kind', 'when-will-it-arrive', 'can-i-return-it']) {
      expect(ids).toContain(id);
    }
  });

  it('given answers that quote a policy, then each links the page that owns the truth (§2.2)', () => {
    const hrefsOf = (item: { answer: readonly unknown[] }): string[] =>
      JSON.stringify(item.answer).match(/"href":"([^"]+)"/g) ?? [];
    const byId = new Map(
      groups.flatMap((group) => group.questions.map((item) => [item.questionId, item] as const)),
    );

    expect(hrefsOf(byId.get('can-i-return-it') ?? { answer: [] }).join()).toContain(
      '/pages/returns',
    );
    expect(hrefsOf(byId.get('when-will-it-arrive') ?? { answer: [] }).join()).toContain(
      '/pages/shipping',
    );
    // D1 (14g): /commissions is phase 43 (M4) and does not exist, so the commission answer
    // links the page that DOES own the truth today — the contact page, where a commission is
    // one of the seven topics. The rule is unchanged: every answer links a real destination.
    expect(hrefsOf(byId.get('can-i-return-a-commission') ?? { answer: [] }).join()).toContain(
      '/pages/contact',
    );
  });
});

describe('AC 5 — one return window everywhere', () => {
  it('given the FAQ, the returns page and the Setting, then all three say 14 days', async () => {
    // 1. The FAQ answer.
    const returnItem = groups
      .flatMap((group) => group.questions)
      .find((item) => item.questionId === 'can-i-return-it');
    if (returnItem === undefined) throw new Error('can-i-return-it missing from the seed');
    expect(portableTextToPlainText(returnItem.answer)).toContain('14 days');

    // 2. The returns page the answer links to (the same phrase, same number).
    const returnsPage = mapPage(returns);
    const returnsText = JSON.stringify(returnsPage.bodyPortableText);
    expect(returnsText).toContain('14 days');

    // 3. The `returnWindowDays` Setting behind the PDP's hasMerchantReturnPolicy (12D lifted
    //    the ONE emitter; its input is this row).
    const days = await createSettingsRepository().getReturnWindowDays();
    expect(days).toBe(14);
  });
});
