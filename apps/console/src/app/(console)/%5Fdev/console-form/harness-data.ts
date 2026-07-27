import 'server-only';

import { findProductText, type ProductText } from '@repo/db/repositories/product-write';
import { sql } from 'drizzle-orm';

import { consoleDatabase } from '../../../../server/database';
import { readLockdownState } from '../../../../server/lockdown';

/**
 * The dev-only harness's read side (phase 34d §2.5).
 *
 * It reads an EXISTING Product's text and version so the `ConsoleForm` has something real to drive
 * `product.update` against — and it reads the lockdown state through `server/lockdown.ts` (the SAME
 * source the shell's banner uses; never a second source). No mutation, no `AuditLog` row: a read.
 */

export type HarnessData = {
  readonly product: ProductText | null;
  readonly locked: boolean;
};

/** The first live Product on the shop — the harness edits whichever the seed gives it. */
async function firstProductId(): Promise<string | null> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "id" FROM "Product" WHERE "deletedAt" IS NULL LIMIT 1`,
  );
  const rows = result.rows as unknown as readonly { id: string }[];
  return rows[0]?.id ?? null;
}

export async function loadHarnessData(productId?: string): Promise<HarnessData> {
  const id = productId ?? (await firstProductId());
  const product = id === null ? null : await findProductText(consoleDatabase.db, id);
  const lockdown = await readLockdownState();
  return { product, locked: lockdown.locked };
}
