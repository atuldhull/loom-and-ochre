import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 7D AC 10 — BreadcrumbList matches the visible trail exactly; ItemList matches the
 * rendered cards, in the same order; both are structurally valid schema.org JSON.
 */

type ListItem = { '@type': string; position: number; name?: string; item?: string; url?: string };
type JsonLd = {
  '@context': string;
  '@type': string;
  itemListElement: ListItem[];
  numberOfItems?: number;
};

async function jsonLdBlocks(page: Page): Promise<JsonLd[]> {
  const raw = await page.locator('script[type="application/ld+json"]').allTextContents();
  return raw.map((text) => JSON.parse(text) as JsonLd);
}

test('BreadcrumbList mirrors the visible trail on an L2 PLP', async ({ page }) => {
  await page.goto('/shop/gond/gond-birds-and-beasts');
  const blocks = await jsonLdBlocks(page);
  const breadcrumb = blocks.find((block) => block['@type'] === 'BreadcrumbList');
  expect(breadcrumb).toBeDefined();
  expect(breadcrumb?.['@context']).toBe('https://schema.org');

  const visible = await page
    .locator('nav[aria-label="Breadcrumb"] a, nav[aria-label="Breadcrumb"] [aria-current="page"]')
    .allTextContents();
  expect(breadcrumb?.itemListElement.map((item) => item.name)).toEqual(visible);
  expect(breadcrumb?.itemListElement.map((item) => item.position)).toEqual(
    visible.map((_, index) => index + 1),
  );
  for (const item of breadcrumb?.itemListElement ?? []) {
    expect(item['@type']).toBe('ListItem');
    expect(item.item).toMatch(/^http/);
  }
  // The trail's links agree with the DOM's hrefs.
  expect(breadcrumb?.itemListElement[0]?.item).toContain('/shop');
  expect(breadcrumb?.itemListElement[1]?.item).toContain('/shop/gond');
  expect(breadcrumb?.itemListElement[2]?.item).toContain('/shop/gond/gond-birds-and-beasts');
});

test('ItemList matches the rendered cards — same cards, same order', async ({ page }) => {
  await page.goto('/shop/gond/gond-birds-and-beasts');
  const blocks = await jsonLdBlocks(page);
  const itemList = blocks.find((block) => block['@type'] === 'ItemList');
  expect(itemList).toBeDefined();

  const hrefs = await page
    .locator('.ui-product-card__link')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
  expect(itemList?.numberOfItems).toBe(hrefs.length);
  expect(itemList?.itemListElement).toHaveLength(hrefs.length);
  itemList?.itemListElement.forEach((item, index) => {
    expect(item['@type']).toBe('ListItem');
    expect(item.position).toBe(index + 1);
    expect(item.url?.endsWith(hrefs[index] ?? '')).toBe(true);
    expect(item.name).toBeTruthy();
  });
});

test('ItemList positions continue across pages: page 2 starts at 25', async ({ page }) => {
  await page.goto('/shop?page=2');
  const blocks = await jsonLdBlocks(page);
  const itemList = blocks.find((block) => block['@type'] === 'ItemList');
  expect(itemList?.itemListElement[0]?.position).toBe(25);
  expect(itemList?.numberOfItems).toBe(18);
});

test('a faceted PLP keeps its JSON-LD consistent with the filtered grid', async ({ page }) => {
  await page.goto('/shop/madhubani-mithila?colour-family=ochre');
  const blocks = await jsonLdBlocks(page);
  const itemList = blocks.find((block) => block['@type'] === 'ItemList');
  const cards = await page.locator('.ui-product-card__link').count();
  expect(itemList?.numberOfItems).toBe(cards);
});
