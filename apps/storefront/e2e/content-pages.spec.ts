import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Phase 12E §6 — `content-pages.spec.ts`: the nine `/pages/*` slugs, the footer, the FAQ
 * accordion and the axe sweep.
 *
 * There is no real Sanity account (hard rule), so real copy renders only when the LAST-GOOD
 * CACHE is warm: run a local Upstash-REST shim, `pnpm sanity:seed`, then serve. Cold (the
 * plain unconfigured default) the pages render the minimal fallback — still 200, still
 * asserted — and the copy-level assertions SKIP honestly rather than pass falsely. The
 * verifier runs this spec against the warm stack; the 200/no-error sweep holds either way.
 */

const NINE_SLUGS = [
  'about',
  'shipping',
  'returns',
  'care',
  'faq',
  'privacy',
  'terms',
  'accessibility',
  'gpsr',
] as const;

const COLD_MARKER = 'This page is briefly unavailable';

async function isCold(request: APIRequestContext): Promise<boolean> {
  const response = await request.get('/pages/returns');
  return (await response.text()).includes(COLD_MARKER);
}

async function assertNoSeriousAxeViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  );
  expect(
    blocking.map((violation) => `${violation.id}: ${violation.help}`),
    `axe found critical/serious violations on ${label}`,
  ).toEqual([]);
}

test('given the nine slugs, when each is fetched, then every one is 200 with no lorem and no TBD', async ({
  request,
}) => {
  for (const slug of NINE_SLUGS) {
    const response = await request.get(`/pages/${slug}`);
    expect(response.status(), `/pages/${slug} must be 200`).toBe(200);
    const body = await response.text();
    expect(body.toLowerCase()).not.toContain('lorem');
    expect(body).not.toContain('TBD');
  }
});

test('given the nine slugs with a warm cache, when each renders, then exactly one h1 and >= 200 words of body copy', async ({
  request,
  page,
}) => {
  test.skip(await isCold(request), 'cold last-good cache — run the warm stack (sanity:seed)');
  for (const slug of NINE_SLUGS) {
    await page.goto(`/pages/${slug}`);
    await expect(page.locator('h1'), `/pages/${slug} must have exactly one <h1>`).toHaveCount(1);
    const words = (await page.locator('main').innerText())
      .split(/\s+/)
      .filter((word) => word !== '').length;
    expect(words, `/pages/${slug} must carry >= 200 words of copy`).toBeGreaterThanOrEqual(200);
  }
});

test('given any storefront page, when the footer is read, then all nine /pages/* links resolve to 200 and Contact leads The studio column', async ({
  request,
  page,
}) => {
  await page.goto('/shop');

  // AC 2: every one of the nine, linked, resolving 200.
  for (const slug of NINE_SLUGS) {
    const link = page.locator(`footer a[href="/pages/${slug}"]`);
    await expect(link, `footer must link /pages/${slug}`).toHaveCount(1);
    const response = await request.get(`/pages/${slug}`);
    expect(response.status(), `footer link /pages/${slug} must resolve 200`).toBe(200);
  }

  // AC 2: Contact is the FIRST item in The studio column (WCAG 3.2.6, PRD §5.1.0.2).
  const studioColumn = page.locator('footer section', {
    has: page.getByRole('heading', { name: 'The studio' }),
  });
  const firstLink = studioColumn.locator('ul a').first();
  await expect(firstLink).toHaveText('Contact');
  await expect(firstLink).toHaveAttribute('href', '/pages/contact');

  // Every footer route is present. `/pages/contact`, `/journal` and `/studio` now RESOLVE
  // (14f closed the last of the three — `contact.spec.ts` asserts its 200 and AC-CONT-01
  // follows the link from three different pages). `/commissions` and `/trade` are still
  // honestly inert: their phases have not landed, and §3 says link to them, never stub them.
  for (const href of ['/pages/contact', '/journal', '/studio', '/commissions', '/trade']) {
    await expect(page.locator(`footer a[href="${href}"]`)).toHaveCount(1);
  }

  // AC 2 / rule 6: the newsletter checkbox renders UNTICKED — no checked, no defaultChecked.
  const consent = page.locator('footer input[type="checkbox"]');
  await expect(consent).toHaveCount(1);
  await expect(consent).not.toBeChecked();
  expect(await consent.evaluate((el) => el.hasAttribute('checked'))).toBe(false);
});

test('given /pages/faq with a warm cache, when the raw HTML is fetched before any JS runs, then every answer is present — collapsed panels included', async ({
  request,
}) => {
  test.skip(await isCold(request), 'cold last-good cache — run the warm stack (sanity:seed)');
  const html = await (await request.get('/pages/faq')).text();

  // One expanded-by-default answer, one collapsed answer from a later group, and one from
  // the LAST group — all in the initial HTML (AC 3; a collapsed panel is `hidden`, not
  // absent, and never a fetch).
  const sentences = [
    'A one-of-one is a single physical painting with its own photographs', // expanded (top three)
    'no price appears anywhere in the box', // collapsed (Gifts)
    'One room, one north window, one pair of hands', // collapsed (The studio, last group)
    'Photograph the box and the piece within 48 hours', // collapsed (Returns & damage)
  ];
  for (const sentence of sentences) {
    expect(html, `the server HTML must carry "${sentence}"`).toContain(sentence);
  }

  // The FAQPage JSON-LD rides the same HTML, from the same data (§2.4).
  expect(html).toContain('"@type":"FAQPage"');
  expect(html).toContain('Is it really one of a kind?');
});

test('given /pages/faq with a warm cache, when it renders, then six h2 groups and exactly the top three questions arrive expanded', async ({
  request,
  page,
}) => {
  test.skip(await isCold(request), 'cold last-good cache — run the warm stack (sanity:seed)');
  await page.goto('/pages/faq');

  // Six visible <h2> group headings, in the §2.2 order, scoped to main (the footer carries
  // its own h2 column headings; the MobileAccordion twin h2 is display:none and out of the
  // accessibility tree, so the role query sees exactly six inside main).
  const groups = page.locator('main').getByRole('heading', { level: 2 });
  await expect(groups).toHaveText([
    'The pieces',
    'Ordering & delivery',
    'Returns & damage',
    'Commissions',
    'Gifts',
    'The studio',
  ]);

  // §5.1.25: the top three most-asked are expanded on arrival — and ONLY those three
  // question triggers (group toggles are hidden at desktop width).
  const expanded = page.locator('.ui-accordion__trigger[aria-expanded="true"]');
  await expect(expanded).toHaveText([
    'Is it really one of a kind?',
    'When will it arrive?',
    'Can I return it?',
  ]);
});

test('given the FAQ accordion, when driven by keyboard, then Enter and Space both toggle and focus stays visible', async ({
  request,
  page,
}) => {
  test.skip(await isCold(request), 'cold last-good cache — run the warm stack (sanity:seed)');
  await page.goto('/pages/faq');

  // A collapsed question (not in the top three) — a STABLE locator by accessible name (an
  // attribute-based locator would re-resolve to a different button once this one expands).
  const trigger = page.getByRole('button', { name: 'It arrived damaged. What now?' });
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.focus();

  // AC-FAQ-02: Enter opens, Space closes — a native <button> inside a heading. The first
  // press polls until hydration has attached the handler (prod hydrates in well under 5 s).
  await expect(async () => {
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true', { timeout: 250 });
  }).toPass({ timeout: 5000 });
  await page.keyboard.press('Space');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  // Visible focus: the token ring (2px solid), never outline: none.
  const outline = await trigger.evaluate((element) => {
    const style = getComputedStyle(element);
    return { width: style.outlineWidth, style: style.outlineStyle };
  });
  expect(outline.style).toBe('solid');
  expect(outline.width).toBe('2px');
});

// AC 10: zero critical/serious axe violations on all nine (the FAQ and returns carry the
// most interactive surface; the other seven are cheap).
for (const slug of NINE_SLUGS) {
  test(`given /pages/${slug}, when axe runs, then zero critical/serious violations`, async ({
    page,
  }) => {
    await page.goto(`/pages/${slug}`);
    await assertNoSeriousAxeViolations(page, `/pages/${slug}`);
  });
}
