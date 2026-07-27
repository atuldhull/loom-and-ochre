import { buildFaqPageJsonLd, type FaqGroup, type Page } from '@repo/core';
import {
  Accordion,
  Container,
  MobileAccordion,
  PortableTextRenderer,
  type PortableTextResolvers,
  Breadcrumbs,
} from '@repo/ui';

import { breadcrumbNode, crumbsFor, origin, PageJsonLd } from './page-chrome';

/**
 * The `faq` template — `/pages/faq` (phase 12E §2.2/§2.4; PRD §5.1.25).
 *
 * Every answer is server-rendered into the initial HTML — a collapsed panel is the `hidden`
 * attribute, never an absent node and never a fetch (AC 3; rule 5). The `FAQPage` JSON-LD is
 * built from the SAME `page.faqGroups` this component walks, merged into the page's single
 * `@graph` beside the breadcrumb — one source, so the markup and the visible text can never
 * disagree (§2.4).
 *
 * Groups: each an `<h2>`, collapsed below `bp.md` except the first (§5.1.25 mobile delta —
 * the `MobileAccordion` CSS pattern, one server DOM at every width). Questions: APG
 * `Accordion` items; the top three most-asked arrive expanded (§5.1.25) — expansion state,
 * NOT presence: every other answer is in the HTML too.
 */

/** §5.1.25's top three, matched by the seed's stable `questionId`s. */
const TOP_THREE_QUESTION_IDS: readonly string[] = [
  'is-it-really-one-of-a-kind',
  'when-will-it-arrive',
  'can-i-return-it',
];

function FaqQuestions({
  group,
  resolvers,
}: {
  readonly group: FaqGroup;
  readonly resolvers: PortableTextResolvers;
}) {
  return (
    <>
      {group.questions.map((item, index) => {
        const question = item.question?.trim() ?? '';
        if (question === '' || item.answer.length === 0) return null;
        return (
          <Accordion
            key={item.questionId ?? `q${String(index)}`}
            heading={question}
            defaultExpanded={
              item.questionId !== null && TOP_THREE_QUESTION_IDS.includes(item.questionId)
            }
          >
            <PortableTextRenderer blocks={item.answer} resolvers={resolvers} />
          </Accordion>
        );
      })}
    </>
  );
}

export function FaqTemplate({
  page,
  slug,
  resolvers,
}: {
  readonly page: Page;
  readonly slug: string;
  readonly resolvers: PortableTextResolvers;
}) {
  return (
    <Container width="prose" className="py-12 md:py-16">
      {/* §2.4: ONE @graph — the breadcrumb and the FAQPage node from the same faqGroups[]
          the accordions below render. */}
      <PageJsonLd
        nodes={[
          breadcrumbNode(page, slug),
          buildFaqPageJsonLd(page.faqGroups, `${origin}/pages/${slug}`),
        ]}
      />

      <div className="mb-8">
        <Breadcrumbs items={crumbsFor(page)} />
      </div>

      {/* §2.2: exactly ONE <h1>. Groups are h2, questions are h3 — levels never skip. */}
      <h1 className="font-display text-display-l text-ink-primary">{page.title}</h1>
      {page.dek !== null && page.dek.trim() !== '' && (
        <p className="mt-4 text-body-l text-ink-secondary">{page.dek}</p>
      )}

      <div className="mt-8">
        <PortableTextRenderer blocks={page.bodyPortableText} resolvers={resolvers} />
      </div>

      {page.faqGroups.map((group, index) => {
        const groupKey = group.groupKey?.trim() ?? '';
        if (groupKey === '' || group.questions.length === 0) return null;
        return (
          <section key={groupKey} className="ui-faq-group">
            {/* §5.1.25 mobile delta: below bp.md all groups are collapsed except the first;
                at ≥ bp.md the h2 is static and every group's questions are visible. */}
            <MobileAccordion heading={groupKey} defaultExpanded={index === 0}>
              <FaqQuestions group={group} resolvers={resolvers} />
            </MobileAccordion>
          </section>
        );
      })}
    </Container>
  );
}
