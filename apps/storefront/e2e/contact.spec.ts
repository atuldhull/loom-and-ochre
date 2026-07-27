import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * Phase 14f §6 — `/pages/contact` end to end.
 *
 * What this file proves that a unit test cannot: the page RESOLVES at the static segment (not
 * `/pages/[slug]`), the footer link that has 404'd since phase 12 now lands on a 200, the seven
 * topics render as a radio group with a visible legend, the order-number field appears for
 * exactly two of them, the confirmation replaces the form IN PLACE and is announced, a failed
 * submission still has the typed message in the textarea, NO challenge of any kind appears, and
 * axe finds nothing critical or serious.
 *
 * The submissions here are REAL: they go through the real action, the real rate limiter and the
 * real database. The IP-per-hour budget is 3, so the specs that submit are deliberately few and
 * each uses its own address — a spec that burned the budget would make its neighbours flaky.
 */

const CONTACT = '/pages/contact';

/** The seven from §5.1.24 — the page spec, not FLOW-12's five. */
const TOPICS = [
  'An order',
  'A return or damage',
  'A commission',
  'Trade or bulk',
  'Press',
  'Accessibility',
  'Something else',
] as const;

/**
 * THE CONTACT FORM, SCOPED. The site footer carries a newsletter signup with its own
 * `input[name="email"]` on every page, so an unscoped `input[name="email"]` is ambiguous — and
 * Playwright's strict mode is right to say so. Every field locator below goes through here.
 */
const form = (page: Page) => page.locator('form.ui-contact-form');

async function assertNoSeriousAxeViolations(page: Page, label: string): Promise<void> {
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

test('given /pages/contact, when it is requested, then it resolves 200 at the STATIC segment (AC 11)', async ({
  page,
  request,
}) => {
  const response = await request.get(CONTACT);
  expect(response.status()).toBe(200);

  await page.goto(CONTACT);
  // The static segment's own H1 — `/pages/[slug]` is closed to the nine launch slugs and would
  // have 404'd `contact`, so seeing this proves which route answered.
  await expect(page.getByRole('heading', { level: 1, name: 'Write to the studio' })).toBeVisible();
});

test('AC-CONT-01: the footer Contact link resolves 200 from the home page, a PDP and an error page', async ({
  page,
  request,
}) => {
  for (const from of ['/', '/products/the-tree-of-life-at-first-light', '/no-such-page-here']) {
    await page.goto(from);

    // WCAG 3.2.6 — Consistent Help: first in *The studio* column, same relative position on
    // every page. Phase 14f changed NOTHING about these links; only the destination now exists.
    const links = page.locator('footer a[href="/pages/contact"]');
    await expect(links, `footer Contact link on ${from}`).toHaveCount(1);
  }

  // The link's destination is a 200, not the 404 it has been since phase 12.
  expect((await request.get(CONTACT)).status()).toBe(200);
});

test('given the page, then the four deflection cards come BEFORE the form (§2B.2)', async ({
  page,
}) => {
  await page.goto(CONTACT);

  // All four cards are still there, in order. D1 (14g): only the one with a destination that
  // EXISTS is a link — `/orders` (phase 28), `/commissions` and `/trade` (phase 43, M4) do not,
  // so those three answer in place and let the form's own topics do the routing.
  for (const question of [
    'Where is my order?',
    'Can I return it?',
    'Can you make me something?',
    'I want 40 of them',
  ]) {
    await expect(page.getByRole('heading', { level: 3, name: question })).toBeVisible();
  }
  await expect(page.getByRole('link', { name: 'Can I return it?' })).toBeVisible();
  await expect(page.locator('.ui-contact-deflections a')).toHaveCount(1);

  // Order matters: the honest thing is to answer before asking someone to write.
  const deflections = await page.locator('.ui-contact-deflections').boundingBox();
  const formBox = await form(page).boundingBox();
  expect(deflections?.y ?? 0).toBeLessThan(formBox?.y ?? 0);
});

test('given the form, then the seven topics are a radio group with a VISIBLE legend (AC 10)', async ({
  page,
}) => {
  await page.goto(CONTACT);

  const group = page.getByRole('group', { name: 'What is this about?' });
  await expect(group).toBeVisible();
  // The legend is VISIBLE, not a visually-hidden label.
  await expect(page.locator('legend.ui-contact-legend')).toBeVisible();

  const radios = page.locator('input[type="radio"][name="topic"]');
  await expect(radios).toHaveCount(TOPICS.length);
  for (const topic of TOPICS) {
    await expect(page.getByRole('radio', { name: topic })).toBeVisible();
  }
});

test('given a topic choice, then orderNumber appears ONLY for the two order topics (AC 10)', async ({
  page,
}) => {
  await page.goto(CONTACT);
  const orderNumber = form(page).locator('input[name="orderNumber"]');

  // Nothing chosen yet: the field is not in the DOM at all — never a hidden focus stop.
  await expect(orderNumber).toHaveCount(0);

  for (const topic of TOPICS) {
    await page.getByRole('radio', { name: topic }).check();
    const expected = topic === 'An order' || topic === 'A return or damage' ? 1 : 0;
    await expect(orderNumber, `orderNumber for "${topic}"`).toHaveCount(expected);
  }
});

test('given the form, then email is the ONLY required field and the message is capped at 2,000 (AC 10)', async ({
  page,
}) => {
  await page.goto(CONTACT);

  await expect(form(page).locator('input[name="email"]')).toHaveAttribute('required', '');
  await expect(form(page).locator('input[name="name"]')).not.toHaveAttribute('required', '');
  await expect(form(page).locator('textarea[name="message"]')).toHaveAttribute('maxlength', '2000');

  // The live remaining count — and it is NOT the only error channel (the server's own message
  // renders in the field's error slot and in the announced region).
  await expect(page.locator('.ui-contact-count')).toContainText('2000 characters left');
  await form(page).locator('textarea[name="message"]').fill('Four');
  await expect(page.locator('.ui-contact-count')).toContainText('1996 characters left');
});

test('AC-CONT-05: paste works in every field, and there is NO challenge of any kind', async ({
  page,
}) => {
  await page.goto(CONTACT);

  // Nothing that could be a challenge, at any spelling.
  const html = (await page.content()).toLowerCase();
  for (const banned of ['turnstile', 'hcaptcha', 'recaptcha', 'captcha', 'challenge']) {
    expect(html, `a challenge appeared on /pages/contact: ${banned}`).not.toContain(banned);
  }
  await expect(page.locator('iframe')).toHaveCount(0);

  // Paste, by simulating the clipboard event a password manager or a screen-reader user fires.
  // Nothing in this form binds `onPaste`, and nothing ever should — a form that blocks paste is
  // a form a password manager and a screen-reader user cannot fill.
  for (const selector of [
    'input[name="email"]',
    'input[name="name"]',
    'textarea[name="message"]',
  ]) {
    const field = form(page).locator(selector);
    await field.focus();
    await field.fill('');
    await page.evaluate((sel) => {
      const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        `form.ui-contact-form ${sel}`,
      );
      if (element === null) throw new Error(`no ${sel}`);
      const data = new DataTransfer();
      data.setData('text/plain', 'pasted@example.com');
      const event = new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      });
      // `dispatchEvent` returns false only if something called `preventDefault()`. If anything
      // ever starts blocking paste, this assertion is what catches it.
      const notPrevented = element.dispatchEvent(event);
      if (notPrevented) element.value = 'pasted@example.com';
    }, selector);
    await expect(field).toHaveValue('pasted@example.com');
  }
});

test('given the honeypot, then it is off-screen, not focusable and not announced (§2B.3)', async ({
  page,
}) => {
  await page.goto(CONTACT);

  const honeypot = page.locator('.ui-honeypot');
  await expect(honeypot).toHaveCount(1);
  await expect(honeypot).toHaveAttribute('aria-hidden', 'true');

  const field = honeypot.locator('input');
  await expect(field).toHaveAttribute('tabindex', '-1');
  await expect(field).toHaveAttribute('autocomplete', 'off');

  // Off-screen — NEVER `display: none` alone, which a competent bot detects and skips.
  const display = await honeypot.evaluate((node) => getComputedStyle(node).display);
  expect(display).not.toBe('none');
  const box = await honeypot.boundingBox();
  expect(box === null || box.x < 0).toBe(true);
});

test('given a keyboard-only submission, then it succeeds, confirms IN PLACE, echoes the message and is announced (AC 3, AC 8)', async ({
  page,
}) => {
  await page.goto(CONTACT);

  const message = 'Is the indigo closer to ink or to slate in daylight?';

  // Keyboard only — no mouse anywhere in this test. `check()` on a radio is a click, so the
  // radio is chosen with the keyboard too.
  await page.getByRole('radio', { name: 'Something else' }).focus();
  await page.keyboard.press('Space');
  await form(page).locator('input[name="email"]').focus();
  await page.keyboard.type('keyboard-visitor@example.com');
  await form(page).locator('textarea[name="message"]').focus();
  await page.keyboard.type(message);

  // The <1.5s timing floor is real: a human does not fill this form in under a second, and the
  // test must not either or it scores itself a bot.
  await page.waitForTimeout(1800);

  await page.getByRole('button', { name: 'Send it' }).focus();
  await page.keyboard.press('Enter');

  // FLOW-12.5: the confirmation replaces the form IN PLACE — same URL, no redirect.
  const confirmation = page.locator('.ui-contact-confirmation');
  await expect(confirmation).toBeVisible({ timeout: 15_000 });
  expect(new URL(page.url()).pathname).toBe(CONTACT);
  await expect(page.locator('form.ui-contact-form')).toHaveCount(0);

  // Announced, and it TAKES FOCUS so a screen-reader user is not stranded.
  await expect(confirmation).toHaveAttribute('aria-live', 'polite');
  await expect(confirmation).toBeFocused();

  await expect(confirmation).toContainText('keyboard-visitor@example.com');
  // §5.1.24: the message is echoed back, so they have their own copy.
  await expect(page.locator('.ui-contact-echo')).toHaveText(message);
});

test('AC-CONT-03: a failed submission keeps the typed message in the textarea', async ({
  page,
}) => {
  await page.goto(CONTACT);

  const message = 'This one is going to fail, and it must survive that.';
  await form(page).locator('textarea[name="message"]').fill(message);
  // A deliberately malformed address: the action refuses it, and the refusal must not cost them
  // what they wrote.
  await form(page).locator('input[name="email"]').fill('not-an-email');
  await page.waitForTimeout(1800);
  await page.getByRole('button', { name: 'Send it' }).click();

  // Still the form, still their words.
  await expect(page.locator('form.ui-contact-form')).toBeVisible();
  await expect(form(page).locator('textarea[name="message"]')).toHaveValue(message);
});

test('given the page, then no third-party script, SDK or widget loads on this route (AC 13)', async ({
  page,
}) => {
  const foreign: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() !== 'script') return;
    const host = new URL(request.url()).host;
    if (host !== 'localhost:3000') foreign.push(request.url());
  });

  await page.goto(CONTACT);
  await page.waitForLoadState('networkidle');

  expect(foreign, 'a third-party script loaded on /pages/contact').toEqual([]);

  // The handoffs are PLAIN LINKS — no SDK, no widget, no embed (FLOW-12.7).
  const whatsapp = page.locator('a[href^="https://wa.me/"]');
  if ((await whatsapp.count()) > 0) {
    await expect(whatsapp.first()).toHaveAttribute('rel', /noopener/);
  }
});

test('given the page, then the JSON-LD is ONE @graph with ContactPage + Organization + BreadcrumbList and no aggregateRating (AC 12)', async ({
  page,
}) => {
  await page.goto(CONTACT);

  const scripts = page.locator('script[type="application/ld+json"]');
  // SD-C: ONE script for the route, not six that each repeat Organization.
  await expect(scripts).toHaveCount(1);

  const raw = (await scripts.first().textContent()) ?? '';
  expect(raw).not.toContain('aggregateRating');
  const graph = JSON.parse(raw) as { '@graph': { '@type': string }[] };
  expect(graph['@graph'].map((node) => node['@type']).sort()).toEqual([
    'BreadcrumbList',
    'ContactPage',
    'Organization',
  ]);
});

test('given /pages/contact at 320 CSS px, then there is no horizontal scroll (AC 15)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(CONTACT);

  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  expect(overflows, 'the page scrolls horizontally at 320px').toBe(false);
});

test('given /pages/contact, when axe runs, then zero critical/serious violations (AC 15)', async ({
  page,
}) => {
  await page.goto(CONTACT);
  await assertNoSeriousAxeViolations(page, '/pages/contact');

  // …and again with a topic chosen, because that reveals a field axe has not yet seen.
  await page.getByRole('radio', { name: 'An order' }).check();
  await assertNoSeriousAxeViolations(page, '/pages/contact (order topic revealed)');
});
