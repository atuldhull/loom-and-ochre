import { expect, test } from '@playwright/test';

test('given the app is running, when /healthz is fetched, then it answers 200 with an ok report', async ({
  request,
}) => {
  const response = await request.get('/healthz');

  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/json');
  expect(response.headers()['cache-control']).toContain('no-store');

  const body: unknown = await response.json();
  expect(body).toMatchObject({ status: 'ok', service: 'storefront' });

  const report = body as { buildSha: string; checkedAt: string };
  expect(report.buildSha.length).toBeGreaterThan(0);
  expect(Number.isNaN(Date.parse(report.checkedAt))).toBe(false);
});

test('given the app is running, when the home page is opened, then it renders one heading', async ({
  page,
}) => {
  await page.goto('/');

  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('h1')).not.toBeEmpty();
});
