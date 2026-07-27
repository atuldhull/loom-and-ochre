import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * The shell, driven by a real browser.
 *
 * The things this file proves cannot be proved in jsdom: a native `<dialog>` focus trap, a computed
 * hit box, a 404's response headers, and axe on a page that actually has its stylesheet.
 */

const MOBILE = { width: 360, height: 780 };
const DESKTOP = { width: 1280, height: 800 };

/** A11Y-204 / WCAG 2.5.8: 24×24 is the AA floor; 44×44 is our own floor for a touch target. */
const MIN_TARGET = 24;
const MIN_TOUCH_TARGET = 44;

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

test.describe('the shell — keyboard and focus', () => {
  test('given a fresh page, when Tab is pressed once, then the skip link is first and Enter lands focus in <main>', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/');

    await page.keyboard.press('Tab');

    const focused = page.locator(':focus');
    await expect(focused).toHaveText('Skip to main content');

    // A11Y-15: Enter must MOVE FOCUS, not merely scroll.
    await page.keyboard.press('Enter');
    const focusedId = await page.evaluate(() => document.activeElement?.id ?? '');
    expect(focusedId).toBe('main');
  });

  test('given the mobile menu, when it is opened and closed by keyboard, then focus enters it, is trapped, and returns to the Menu button (F-1, F-2)', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE);
    await page.goto('/');

    const menuButton = page.getByRole('button', { name: 'Menu' });
    await menuButton.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // F-1: focus moves into the dialog, and onto a real control — not an anonymous scroll container.
    const focusOnOpen = await page.evaluate(() => {
      const openDialog = document.querySelector('dialog[open]');
      const active = document.activeElement;
      return {
        inside: openDialog !== null && openDialog.contains(active),
        tag: active?.tagName ?? null,
      };
    });
    expect(focusOnOpen.inside).toBe(true);
    expect(focusOnOpen.tag).toBe('BUTTON');

    /**
     * The trap, asserted the only way it can honestly be asserted.
     *
     * `document.activeElement` is `<body>` whenever focus sits on the BROWSER's own chrome — the
     * address bar. Every browser lets you Tab there from any page, including out of a modal dialog,
     * and no application can or should prevent it: Chromium does exactly this from a textbook
     * three-button `<dialog>` too (measured). So "activeElement is always inside the dialog" is a
     * property no correct page can satisfy, and asserting it would only teach us to hand-roll a
     * focus trap that fights the platform.
     *
     * What WCAG actually requires, and what a broken trap would violate, is this: focus must never
     * land on a focusable element BEHIND the dialog — the skip link, the header buttons, a footer
     * link. The background is `inert`, so it must be unreachable. That is what we assert, in both
     * directions, and it is the assertion that would have caught a non-modal `show()`.
     */
    const focusIsNeverBehindTheDialog = async (key: 'Tab' | 'Shift+Tab') => {
      for (let index = 0; index < 25; index += 1) {
        await page.keyboard.press(key);

        const landedBehindTheDialog = await page.evaluate(() => {
          const openDialog = document.querySelector('dialog[open]');
          const active = document.activeElement;

          if (openDialog === null || active === null) return false;
          if (active === document.body) return false; // the browser's own chrome — allowed.

          return !openDialog.contains(active); // a page element behind the sheet — never allowed.
        });

        expect(landedBehindTheDialog, `${key} escaped the sheet on press ${index + 1}`).toBe(false);
      }
    };

    await focusIsNeverBehindTheDialog('Tab');
    await focusIsNeverBehindTheDialog('Shift+Tab');

    /**
     * The background is inert while the sheet is open — the platform gives us this because we used
     * `showModal()`, and a hand-rolled trap would not.
     *
     * This is asserted two ways, both of which have teeth. `:modal` matches ONLY a dialog in the top
     * layer, i.e. one opened with `showModal()` — a `show()` regression flips it to false. And then
     * we prove the consequence that actually matters to a user: an element BEHIND the sheet cannot
     * take focus even when something tries to hand it focus directly.
     *
     * (What used to stand here was `document.body.style.overflow !== 'visible'`. That inline style
     * is `''` on a page that never sets it, and `'' !== 'visible'` is true on every page ever
     * written — it passed whether or not the sheet was modal, whether or not it was even open.)
     */
    const inertness = await page.evaluate(() => {
      const openDialog = document.querySelector('dialog[open]');
      const behind = document.querySelector<HTMLElement>('header button, header a');

      behind?.focus();

      return {
        isModal: openDialog?.matches(':modal') ?? false,
        focusStuckBehind: behind !== null && document.activeElement === behind,
      };
    });

    expect(inertness.isModal, 'the sheet must be opened with showModal(), not show()').toBe(true);
    expect(inertness.focusStuckBehind, 'an element behind an inert background took focus').toBe(
      false,
    );

    // F-2: Escape closes it and focus returns to the exact element that opened it.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(menuButton).toBeFocused();
  });

  test('given the open sheet, when the close button is used, then it closes and focus returns to the Menu button', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE);
    await page.goto('/');

    const menuButton = page.getByRole('button', { name: 'Menu' });
    await menuButton.click();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.getByRole('button', { name: 'Close menu' }).click();

    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(menuButton).toBeFocused();
  });

  test('given the desktop Shop trigger, when it is hovered, then the panel does NOT open; when clicked, it does (FR-DS-086)', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/');

    const trigger = page.getByRole('button', { name: 'Shop' });
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await trigger.hover();
    await page.waitForTimeout(400); // longer than any hover-intent delay would be
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    // AMENDMENT-02 tree (07a re-cut the nav; this spec was re-cut in 07c when it went stale).
    await expect(page.getByRole('link', { name: 'Tree of Life & Nature' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();
  });
});

test.describe('the shell — the taxonomy', () => {
  // AMENDMENT-02 (paintings-first): 3 traditions, 10 leaves. This spec still carried the
  // retired 5-L1/19-leaf canon tree after 07a's nav re-cut — re-cut here (07c).
  test('given the mobile sheet, when every accordion is expanded, then all 10 leaves are reachable and unique', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE);
    await page.goto('/');

    await page.getByRole('button', { name: 'Menu' }).click();

    for (const label of ['Madhubani / Mithila', 'Gond', 'Pichwai & Kalamkari']) {
      await page.getByRole('group').filter({ hasText: label }).first().locator('summary').click();
    }

    const hrefs = await page
      .locator('dialog[open] a[href^="/shop/"]')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));

    const leaves = hrefs.filter((href) => href.split('/').length === 4);
    expect(new Set(leaves).size).toBe(10);
  });

  test('given any page, when the DOM is searched, then no reserved category slug appears', async ({
    page,
  }) => {
    await page.goto('/');
    const html = await page.content();

    for (const slug of ['jewellery', 'stationery', 'apparel', 'kits-and-patterns']) {
      expect(html).not.toContain(slug);
    }
  });
});

test.describe('the shell — target sizes (A11Y-204)', () => {
  for (const [name, viewport] of [
    ['360x780', MOBILE],
    ['1280x800', DESKTOP],
  ] as const) {
    test(`given ${name}, when every header and footer target is measured, then each is >= 44x44`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto('/');

      const targets = page.locator('header a, header button, footer a, footer button');
      const count = await targets.count();
      expect(count).toBeGreaterThan(0);

      const undersized: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const target = targets.nth(index);
        if (!(await target.isVisible())) continue;

        const box = await target.boundingBox();
        if (box === null) continue;

        if (box.width < MIN_TOUCH_TARGET || box.height < MIN_TOUCH_TARGET) {
          undersized.push(
            `${(await target.textContent()) ?? (await target.getAttribute('aria-label')) ?? '?'}: ${String(Math.round(box.width))}x${String(Math.round(box.height))}`,
          );
        }
      }

      expect(undersized, 'every header/footer target must be at least 44x44').toEqual([]);
    });
  }

  test('given the open sheet at 360x780, when every target is measured, then each is >= 24x24', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE);
    await page.goto('/');
    await page.getByRole('button', { name: 'Menu' }).click();

    const targets = page.locator('dialog[open] a, dialog[open] button, dialog[open] summary');
    const count = await targets.count();

    for (let index = 0; index < count; index += 1) {
      const target = targets.nth(index);
      if (!(await target.isVisible())) continue;

      const box = await target.boundingBox();
      if (box === null) continue;

      expect(box.width).toBeGreaterThanOrEqual(MIN_TARGET);
      expect(box.height).toBeGreaterThanOrEqual(MIN_TARGET);
    }
  });
});

test.describe('the footer', () => {
  test('given the footer, when the policy links are collected, then all nine /pages/* slugs are there', async ({
    page,
  }) => {
    await page.goto('/');

    for (const slug of [
      'about',
      'shipping',
      'returns',
      'care',
      'faq',
      'privacy',
      'terms',
      'accessibility',
      'gpsr',
    ]) {
      await expect(page.locator(`footer a[href="/pages/${slug}"]`)).toHaveCount(1);
    }

    // A11Y-209 / WCAG 3.2.6 — Consistent Help.
    await expect(page.locator('footer a[href="/pages/contact"]')).toHaveCount(1);
  });

  test('given the newsletter, when the page first renders, then the consent box is unticked (NN-01)', async ({
    page,
  }) => {
    await page.goto('/');

    const consent = page.locator('#newsletter-consent');
    await expect(consent).not.toBeChecked();
  });

  test('given the footer, when it is searched, then there is no trust badge and no currency switcher', async ({
    page,
  }) => {
    await page.goto('/');
    const footer = (await page.locator('footer').innerHTML()).toLowerCase();

    // FR-DS-088.
    for (const banned of ['100% secure', 'secure checkout', 'money-back', 'guarantee']) {
      expect(footer).not.toContain(banned);
    }
    // The currency switcher is phase 26. INR only, no picker.
    expect(footer).not.toContain('<select');
  });
});

/**
 * FR-BRD-003 / SEC-030. The 404 is the single uniform response to every path that must not reveal
 * its own existence. Same status, same body, same headers — no exceptions, no special cases, and
 * (deliberately) no `middleware.ts` in the repo to create one.
 */
test.describe('404 parity (FR-BRD-003, SEC-030)', () => {
  test('given three unmatched paths, when each is requested, then the status, body and headers are identical', async ({
    request,
  }) => {
    const paths = ['/definitely-not-a-page', '/admin', '/wp-admin'];

    const responses = await Promise.all(paths.map((path) => request.get(path)));

    for (const response of responses) {
      expect(response.status()).toBe(404);
    }

    /**
     * The rendered markup must be identical across the three paths — that is the whole of SEC-030:
     * an admin-shaped path must be indistinguishable from any other path that is simply not there.
     *
     * `<script>` and `<link>` tags are stripped before comparing, and that is not a loophole. This
     * suite runs against `next dev`, and the dev server echoes the requested pathname into its
     * HMR / RSC bootstrap payload — so `/admin` and `/definitely-not-a-page` differ by exactly the
     * 16 characters of the path itself, inside a dev-only <script>. Nothing that renders differs.
     * Verified against a production build (`next start`), where no stripping is needed and all
     * three bodies are byte-identical at 36,129 bytes.
     *
     * What remains after stripping is every byte the user is actually served: the <head> metadata
     * and the whole rendered <body>. If a path ever leaked into *that*, this assertion catches it.
     */
    const renderedMarkup = (html: string) =>
      html
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
        .replace(/<link\b[^>]*>/g, '')
        .trim();

    const bodies = await Promise.all(responses.map((response) => response.text()));
    const rendered = bodies.map(renderedMarkup);

    expect(rendered[1]).toBe(rendered[0]);
    expect(rendered[2]).toBe(rendered[0]);

    // And the rendered markup must not contain the requested path at all — the strongest form of
    // the rule, and the one that would actually reveal that a path was recognised.
    for (const [index, path] of paths.entries()) {
      expect(rendered[index]).not.toContain(path);
    }

    const headerNames = ['content-type', 'cache-control', 'x-robots-tag'];
    const fingerprints = responses.map((response) =>
      headerNames.map((name) => `${name}=${response.headers()[name] ?? '<absent>'}`).join('|'),
    );
    expect(fingerprints[1]).toBe(fingerprints[0]);
    expect(fingerprints[2]).toBe(fingerprints[0]);
  });

  test('given the 404 page, when it renders, then it carries the PRD copy and offers real ways forward', async ({
    page,
  }) => {
    const response = await page.goto('/definitely-not-a-page');
    expect(response?.status()).toBe(404);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText("That page isn't here.");
    await expect(page.getByText('It may have moved, or it may never have existed.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Browse the shop' })).toBeVisible();
    // D1 (14g): `Request a commission` pointed at `/commissions` (phase 43, M4) — the recovery
    // path out of a 404 was itself a 404. It is gone; `Write to the studio` reaches a human.
    await expect(page.getByRole('link', { name: 'Request a commission' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Write to the studio' })).toBeVisible();
  });
});

test.describe('the 500 boundary (SEC-040)', () => {
  test('given a server error, when the boundary renders, then it says so honestly and leaks nothing', async ({
    page,
  }) => {
    await page.goto('/dev/boom');

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Something broke at our end.');
    await expect(page.getByText('Not your fault, and nothing you did is lost.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

    /**
     * SEC-040: no stack trace, no exception message, no file path, no vendor name, no env var.
     *
     * Note what is NOT asserted here: a bare `not.toContain('at ')`. The locked copy is "Something
     * broke **at** our end." — so that assertion fails on the correct page and passes on no page at
     * all. What a leak actually looks like is a stack *frame*, so that is what we look for.
     */
    const body = await page.locator('main').innerText();

    expect(body).not.toContain('Deliberate failure');
    expect(body).not.toContain('.tsx');
    expect(body).not.toContain('Error:');
    // A stack frame: "at BoomPage (", "at Object.<anonymous>", "at /src/...".
    expect(body).not.toMatch(/\bat\s+[\w$.<>]+\s*\(/);
    expect(body).not.toMatch(/\bat\s+[/\\]/);
    // The digest is the ONLY reference we show, and it is digits. Scoped to <main>: in dev, Next's
    // own error overlay renders digit-only counters of its own, and it is not what we are testing.
    await expect(page.locator('main code')).toHaveText(/^\d+$/);
  });
});

test.describe('the document', () => {
  test('given any page, when <html> is inspected, then lang is en-IN and zoom is not disabled', async ({
    page,
  }) => {
    await page.goto('/');

    // SEO-20.
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-IN');

    // A11Y-210: `maximum-scale` and `user-scalable` are banned outright.
    const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
    expect(viewport).toBeTruthy();
    expect(viewport ?? '').not.toContain('maximum-scale');
    expect(viewport ?? '').not.toContain('user-scalable');
  });

  test('given the rendered head, when the font preloads are counted, then there are exactly two (NFR-DS-003)', async ({
    page,
  }) => {
    await page.goto('/');

    // Over-preloading demotes the LCP image, so the cap is not a style — it is a budget.
    await expect(page.locator('head link[rel="preload"][as="font"]')).toHaveCount(2);
  });
});

test.describe('axe — zero critical, zero serious (A11Y-215)', () => {
  for (const [name, viewport] of [
    ['360x780', MOBILE],
    ['1280x800', DESKTOP],
  ] as const) {
    test(`given the home page at ${name}, when axe runs, then there are no critical or serious violations`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto('/');
      await assertNoSeriousAxeViolations(page, `/ at ${name}`);
    });

    test(`given the 404 page at ${name}, when axe runs, then there are no critical or serious violations`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto('/definitely-not-a-page');
      await assertNoSeriousAxeViolations(page, `404 at ${name}`);
    });

    test(`given the 500 page at ${name}, when axe runs, then there are no critical or serious violations`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto('/dev/boom');
      await assertNoSeriousAxeViolations(page, `/dev/boom at ${name}`);
    });
  }

  test('given the open menu sheet at 360x780, when axe runs, then there are no critical or serious violations', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE);
    await page.goto('/');
    await page.getByRole('button', { name: 'Menu' }).click();
    await assertNoSeriousAxeViolations(page, 'the open menu sheet');
  });
});

test.describe('/dev/tokens', () => {
  test('given development, when /dev/tokens is opened, then it returns 200 and renders the tokens', async ({
    page,
  }) => {
    const response = await page.goto('/dev/tokens');
    expect(response?.status()).toBe(200);

    await expect(page.getByRole('heading', { level: 1, name: 'Design tokens' })).toBeVisible();

    // `.first()`: a token name legitimately appears more than once on this page — `color.surface.page`
    // is both a swatch in the colour list and the named baseline in the contrast column's caption.
    // Two matches is correct; a strict-mode locator would fail on the correct page.
    for (const token of [
      'color.surface.page',
      'type.body.m',
      'space.0-5',
      'radius.pill',
      'motion.drawer',
    ]) {
      await expect(page.getByText(token).first()).toBeVisible();
    }
  });
});
