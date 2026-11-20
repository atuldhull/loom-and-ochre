import { selectPublishedJournalPosts } from '@repo/core';
import { seoRepository } from '@repo/db/repositories/seo';
import { settingsRepository } from '@repo/db/repositories/settings';
import { Breadcrumbs, Container } from '@repo/ui';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { POLICY_SLUGS, type PolicySlug } from '../../../lib/content-pages';
import { loadJournalPosts } from '../../../lib/journal/content';
import { buildRouteMetadata } from '../_seo/metadata';

/**
 * `/sitemap` — the HTML sitemap (phase 15b §2.4; PRD §17.3's own row, §17.5.2, SEO-14).
 *
 * It is not a courtesy page. On a catalogue where PDPs churn it is a stable internal-link
 * surface for the pages that would otherwise be orphaned when a Collection is retired (IL-7:
 * it is the backstop that keeps every indexable page ≤ 3 clicks from `/`).
 *
 * What it lists, and why each decision is what it is:
 *  - **`the-sold-archive` IS listed**, even though it is `noindex` at Collection level — that
 *    is §17.3's own row (`❌` in the XML column, `✅` in the HTML one). The archive page is a
 *    thin duplicate for the index; its member PDPs are the asset, and this is a crawl path to
 *    them (SD-7, RD-5).
 *  - **No PDPs** (§17.5.2: "we do not list 2,000 PDPs" — the Category pages and the
 *    Collections are the crawl path).
 *  - **Nothing in `PENDING_ROUTES`.** `/commissions`, `/commissions/request`,
 *    `/commissions/gallery`, `/trade`, `/search` and the private surfaces do not exist and
 *    return 404; a link to one would be a dead link, and the dead-link gate would say so.
 *
 * `force-dynamic` for the same reason every other catalogue-reading route is: the Category and
 * Collection lists are live Postgres reads, and a Collection that opened this morning must
 * appear this morning.
 */

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return buildRouteMetadata('/sitemap', undefined, {
    // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
    title: `Everything on this site · ${await settingsRepository.brandName()}`,
    description:
      'Every page of the shop in one list — the traditions, the collections, the journal and the studio.',
  });
}

/** §17.5.2 caps the Journal list at the 20 most recent posts; the index carries the rest. */
const JOURNAL_LINK_COUNT = 20;

/** Human labels for the nine `/pages/{slug}` documents — the footer's own words. */
const PAGE_LABELS: Readonly<Record<PolicySlug, string>> = {
  about: 'About the studio',
  shipping: 'Shipping',
  returns: 'Returns',
  care: 'Care',
  faq: 'Frequently asked questions',
  privacy: 'Privacy',
  terms: 'Terms',
  accessibility: 'Accessibility',
  gpsr: 'GPSR and product safety',
  events: 'Exhibitions & events',
};

type Link = { readonly href: string; readonly label: string };

function LinkList({ links, labelledBy }: { links: readonly Link[]; labelledBy: string }) {
  return (
    <ul className="ui-sitemap__list" aria-labelledby={labelledBy}>
      {links.map((link) => (
        <li key={link.href}>
          <a className="ui-link ui-link--standalone text-body-m" href={link.href}>
            {link.label}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Section({ id, heading, children }: { id: string; heading: string; children: ReactNode }) {
  return (
    <section className="ui-sitemap__section" aria-labelledby={id}>
      <h2 className="ui-sitemap__heading font-display text-heading-l text-ink-primary" id={id}>
        {heading}
      </h2>
      {children}
    </section>
  );
}

export default async function HtmlSitemapPage() {
  const [categories, collections, journal] = await Promise.all([
    seoRepository.listCategories(),
    seoRepository.listCollections(),
    loadJournalPosts(),
  ]);

  const l1 = categories.filter((category) => category.depth === 1);
  const childrenOf = (parentSlug: string) =>
    categories.filter((category) => category.parentSlug === parentSlug);

  // Every indexable Collection, PLUS the sold archive (§17.3's HTML-sitemap column).
  const collectionLinks: readonly Link[] = collections
    .filter((collection) => collection.indexable || collection.isSoldArchive)
    .map((collection) => ({
      href: `/collections/${collection.slug}`,
      label: collection.title,
    }));

  const posts = selectPublishedJournalPosts(journal.data ?? [], new Date()).slice(
    0,
    JOURNAL_LINK_COUNT,
  );

  return (
    <Container width="content" className="ui-sitemap">
      <Breadcrumbs
        items={[
          { label: 'Home', href: '/' },
          { label: 'Sitemap', href: null },
        ]}
      />

      <header className="ui-sitemap__head">
        <h1 className="font-display text-display-l text-ink-primary">Everything on this site</h1>
        <p className="text-body-l text-ink-secondary">
          Every page here, in one list. The individual pieces live inside the traditions and the
          collections below — they change too often to list one by one.
        </p>
      </header>

      <Section id="sitemap-shop" heading="The shop">
        <LinkList
          labelledBy="sitemap-shop"
          links={[
            { href: '/', label: 'Home' },
            { href: '/shop', label: 'All work' },
          ]}
        />
        {l1.map((parent) => (
          <div className="ui-sitemap__group" key={parent.slug}>
            <h3
              className="ui-sitemap__subheading font-display text-heading-m text-ink-primary"
              id={`sitemap-category-${parent.slug}`}
            >
              <a className="ui-link ui-link--standalone" href={`/shop/${parent.slug}`}>
                {parent.title}
              </a>
            </h3>
            <LinkList
              labelledBy={`sitemap-category-${parent.slug}`}
              links={childrenOf(parent.slug).map((child) => ({
                href: `/shop/${parent.slug}/${child.slug}`,
                label: child.title,
              }))}
            />
          </div>
        ))}
      </Section>

      {collectionLinks.length > 0 && (
        <Section id="sitemap-collections" heading="Collections">
          <LinkList labelledBy="sitemap-collections" links={collectionLinks} />
        </Section>
      )}

      <Section id="sitemap-journal" heading="Journal">
        <LinkList
          labelledBy="sitemap-journal"
          links={[
            { href: '/journal', label: 'All posts' },
            ...posts.map((post) => ({ href: `/journal/${post.slug}`, label: post.title })),
          ]}
        />
      </Section>

      <Section id="sitemap-studio" heading="The studio">
        <LinkList
          labelledBy="sitemap-studio"
          links={[
            { href: '/studio', label: 'The maker' },
            { href: '/pages/contact', label: 'Contact' },
            ...POLICY_SLUGS.map((slug) => ({
              href: `/pages/${slug}`,
              label: PAGE_LABELS[slug],
            })),
          ]}
        />
      </Section>
    </Container>
  );
}
