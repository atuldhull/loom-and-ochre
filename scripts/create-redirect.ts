import { dbUnpooled, pools } from '@repo/db';
import { createRedirect } from '@repo/db/repositories/redirect';

/**
 * The ONLY sanctioned way to write a `Redirect` outside a migration (phase 15d §7).
 *
 *     pnpm tsx scripts/create-redirect.ts /products/old-slug /products/new-slug "Why."
 *
 * There is no Console (phase 40) and — deliberately — no server action (§1.3), so until phase
 * 32 wraps `createRedirect` in `mutation({ capability: 'redirect.create' })` this script is how
 * a redirect gets written by a human. It calls the repository, so it gets the chain collapse
 * (RD-2), the loop and self refusals (RD-3), the sold-Piece refusal (RD-5) and the one
 * `AuditLog` row in the same transaction — none of which a raw `INSERT` would give, which is
 * exactly why a raw `INSERT INTO "Redirect"` fails review (§4 constraint 1).
 *
 * It is also what `apps/storefront/e2e/seo-redirects.spec.ts` shells out to, so the specs prove
 * the real write path rather than a fixture that resembles it.
 */
async function main(): Promise<void> {
  const [fromPath, toPath, reason] = process.argv.slice(2);
  if (fromPath === undefined || toPath === undefined || reason === undefined) {
    console.error(
      'Usage: pnpm tsx scripts/create-redirect.ts <fromPath> <toPath> "<reason, in the studio\'s own words>"',
    );
    process.exitCode = 1;
    return;
  }

  const result = await dbUnpooled.transaction((tx) =>
    createRedirect(tx, { fromPath, toPath, reason }),
  );

  console.log(`${result.fromPath} -> ${result.toPath} (${result.statusCode})`);
  for (const rewritten of result.rewritten) {
    // RD-2: say which old addresses moved with it. Silence here is how a chain gets believed in.
    console.log(`  collapsed: ${rewritten.fromPath} -> ${rewritten.toPath}`);
  }
}

main()
  .catch((error: unknown) => {
    // A named domain error, in the studio's plain words — never a stack trace as the headline.
    console.error(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await pools.poolUnpooled.end();
    await pools.pool.end();
  });
