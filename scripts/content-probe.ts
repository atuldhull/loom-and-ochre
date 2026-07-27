import { sanityContentPort } from '@repo/adapter-sanity/content-port';

/**
 * scripts/content-probe — the human-visible artefact of phase 12B (§2.4).
 *
 * No page renders yet, but you can SEE the CMS pipe work — and see it DEGRADE. Fetches a PAGE
 * by slug (default `about`) plus `listHomeModules()` through the PORT, and prints the title,
 * the body-block count and `degraded`. Run it against a dead host and it prints
 * `degraded: true` and exits 0 — no stack trace, no unhandled rejection (AC 2).
 *
 * Run with the react-server export condition so the adapter's `import 'server-only'` resolves
 * to the empty stub (see the "content:probe" script). A dev script, not a route.
 */
async function main(): Promise<void> {
  const slug = process.argv[2] ?? 'about';

  const page = await sanityContentPort.getPage(slug);
  const blockCount = page.data?.bodyPortableText.length ?? 0;
  console.log(`PAGE:${slug}`);
  console.log(`  title:      ${page.data?.title ?? '(no such page)'}`);
  console.log(`  blocks:     ${blockCount}`);
  console.log(`  degraded:   ${page.degraded}`);

  const home = await sanityContentPort.listHomeModules();
  console.log(`listHomeModules()`);
  console.log(`  modules:    ${home.data?.length ?? 0}`);
  console.log(`  degraded:   ${home.degraded}`);
}

main().catch((error: unknown) => {
  // The probe must never crash: withLastGood already swallows content failures, so reaching
  // here is a bug in the probe itself, not an outage. Print and still exit 0 so AC 2 holds.
  console.error('content-probe: unexpected error', error);
  process.exit(0);
});
