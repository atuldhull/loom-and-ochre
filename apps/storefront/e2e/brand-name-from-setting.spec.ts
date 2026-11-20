import { dbUnpooled } from '@repo/db';
import { expect, test } from '@playwright/test';
import { sql } from 'drizzle-orm';

/**
 * Phase 34g — the shop name is a `Setting.brandName` row, not `NEXT_PUBLIC_BRAND_NAME`. It must
 * render from the DB on the public surfaces AND follow a change with NO rebuild (the storefront is
 * force-dynamic and reads the Setting live). This is the loop the NN-07 sweep exists to close; a
 * build compiling is not proof it renders (the 34f lesson). One test, sequential, so the shared row
 * is never raced.
 */

const SEEDED = 'PREETISINGHARTS';
const CHANGED = 'Zzz Test Brand Studio';

async function setBrandName(value: string): Promise<void> {
  await dbUnpooled.execute(
    sql`UPDATE "Setting" SET "valueJson" = ${JSON.stringify(value)}::jsonb
        WHERE "key" = 'brandName' AND "scope" = 'GLOBAL' AND "deletedAt" IS NULL`,
  );
}

test('brand name renders from Setting.brandName and follows a change with no rebuild', async ({
  page,
}) => {
  try {
    // Seeded value on the three rendered surfaces.
    await setBrandName(SEEDED);
    await page.goto('/');
    await expect(page).toHaveTitle(new RegExp(SEEDED));
    await expect(page.getByText(SEEDED).first()).toBeVisible(); // the header wordmark
    const seededLd = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(seededLd.some((j) => j.includes('"Organization"') && j.includes(SEEDED))).toBe(true);

    // Change it in the DB; the very next request must reflect it — no rebuild, no deploy.
    await setBrandName(CHANGED);
    await page.goto('/');
    await expect(page).toHaveTitle(new RegExp(CHANGED));
    await expect(page.getByText(CHANGED).first()).toBeVisible();
  } finally {
    await setBrandName(SEEDED); // restore the seeded placeholder
  }
});
