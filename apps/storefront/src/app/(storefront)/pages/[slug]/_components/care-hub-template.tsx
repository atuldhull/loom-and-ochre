import type { Page } from '@repo/core';
import {
  CareHubSection,
  Container,
  PortableTextRenderer,
  type PortableTextResolvers,
  Breadcrumbs,
} from '@repo/ui';

import { breadcrumbNode, crumbsFor, PageJsonLd } from './page-chrome';

/**
 * The `care-hub` template — `/pages/care` (phase 12E §2.2; PRD §5.1.26).
 *
 * Each `careSections[]` entry is anchored by its `care` Tag value (AMENDMENT-02 §3's closed
 * five), so a PDP deep-links `/pages/care#dust-gently` with no hand-maintained mapping. A
 * deep-link arrival expands the section and scrolls it clear of the sticky header
 * (`CareHubSection` + `scroll-margin-top`, A11Y-005). Every section ends with its `care` Tag
 * and the honest way onward — `/shop?care={tag}`, phase 7's EXISTING facet (§2.2: link to it,
 * never a second one).
 */

/** The closed anchor, humanised for the tag line: `dust-gently` → `dust gently`. */
function tagLabel(anchor: string): string {
  return anchor.replace(/-/g, ' ');
}

export function CareHubTemplate({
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
      <PageJsonLd nodes={[breadcrumbNode(page, slug)]} />

      <div className="mb-8">
        <Breadcrumbs items={crumbsFor(page)} />
      </div>

      {/* §2.2: exactly ONE <h1>; the verbatim promise rides the dek, above the fold. */}
      <h1 className="font-display text-display-l text-ink-primary">{page.title}</h1>
      {page.dek !== null && page.dek.trim() !== '' && (
        <p className="mt-4 text-body-l text-ink-secondary">{page.dek}</p>
      )}

      <div className="mt-8">
        <PortableTextRenderer blocks={page.bodyPortableText} resolvers={resolvers} />
      </div>

      {page.careSections.map((section) => (
        <CareHubSection
          key={section.anchor}
          anchor={section.anchor}
          heading={section.heading ?? tagLabel(section.anchor)}
        >
          {(section.body ?? '')
            .split(/\n{2,}/)
            .map((paragraph) => paragraph.trim())
            .filter((paragraph) => paragraph !== '')
            .map((paragraph) => (
              <p key={paragraph.slice(0, 32)} className="m-0 text-body-l text-ink-secondary">
                {paragraph}
              </p>
            ))}
          {/* PRD §5.1.26: the care Tag this section corresponds to, and the pieces that
              carry it — phase 7's live facet. */}
          <p className="ui-care-hub__tags m-0 text-body-s text-ink-muted">
            Care tag: <span className="text-ink-secondary">{tagLabel(section.anchor)}</span>
            {' · '}
            <a className="ui-link ui-link--inline" href={`/shop?care=${section.anchor}`}>
              See the pieces that ask for this
            </a>
          </p>
        </CareHubSection>
      ))}
    </Container>
  );
}
