import { spawn, type ChildProcess } from 'node:child_process';

import { FORBIDDEN_PROPERTIES, FORBIDDEN_TYPES, validateJsonLdGraph } from '@repo/core';

/**
 * scripts/rich-results-check.ts — `pnpm check:structured-data` (phase 10D §2.6; SD-F,
 * SEO-25). Boots the storefront against the seeded database, fetches every fixture route —
 * the three PDPs (one-of-a-kind · sold · variant group) and, since 14f, `/pages/contact`
 * (§2D, AC 12) — extracts EVERY `application/ld+json`
 * payload from the raw initial HTML (no JS runs — SD-A is part of what this proves),
 * parses each and validates against `core/seo/jsonld-requirements`. One error → exit 1.
 *
 * No third-party service, no network egress, no Google API — the requirements table IS
 * the contract. Needs a migrated + seeded database (CI: the compose Postgres the db job
 * already boots; locally: `pnpm db:migrate && pnpm db:seed`).
 */

// A CI harness, not app code: it spawns a child server rather than configuring one, so the
// @repo/env schema (which would demand a full parse) is the wrong tool here — the same
// sanctioned posture as tests/db/seed/run-seed-script.ts.
// eslint-disable-next-line no-restricted-properties
const PORT = process.env.CHECK_PORT ?? '3105';
const BASE_URL = `http://127.0.0.1:${PORT}`;
const BOOT_TIMEOUT_MS = 240_000;

type FixtureKind = 'SINGLE' | 'SOLD' | 'GROUP' | 'CONTACT';

/**
 * The fixture set. The first three are the seed PDPs (db/seed/data/products.ts), one per §2.6
 * shape; the fourth is phase 14f's `/pages/contact` (§2D, AC 12), which is why a fixture now
 * carries its own `path` instead of the check hard-coding `/products/{slug}`.
 */
const FIXTURES: readonly { label: string; path: string; kind: FixtureKind }[] = [
  // ONE_OF_A_KIND, single hidden-default variant → one Product node, no ProductGroup.
  {
    label: 'kohbar-for-a-wedding-morning',
    path: '/products/kohbar-for-a-wedding-morning',
    kind: 'SINGLE',
  },
  // SOLD_ARCHIVED → SoldOut, price RETAINED, priceValidUntil dropped, still one Product.
  { label: 'tree-of-life-giclee-no-3', path: '/products/tree-of-life-giclee-no-3', kind: 'SOLD' },
  // The three-variant selector fixture → exactly one ProductGroup, no parent Product.
  {
    label: 'churning-of-the-ocean-print-run',
    path: '/products/churning-of-the-ocean-print-run',
    kind: 'GROUP',
  },
  // 14f: ContactPage + Organization (with contactPoint) + BreadcrumbList in ONE @graph, and no
  // aggregateRating anywhere (FR-REV-007, SD-E). Depends on the 14f Setting seed for the
  // contactPoint — a missing Setting omits the handoff, so the check states which it was.
  { label: 'pages/contact', path: '/pages/contact', kind: 'CONTACT' },
];

function extractJsonLdPayloads(html: string): string[] {
  const payloads: string[] = [];
  const pattern = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  for (let match = pattern.exec(html); match !== null; match = pattern.exec(html)) {
    payloads.push(match[1] ?? '');
  }
  return payloads;
}

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function graphNodesOf(documents: readonly unknown[]): JsonObject[] {
  const nodes: JsonObject[] = [];
  for (const document of documents) {
    if (!isObject(document)) continue;
    const graph = document['@graph'];
    if (!Array.isArray(graph)) continue;
    for (const node of graph) if (isObject(node)) nodes.push(node);
  }
  return nodes;
}

function containsKeyDeep(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((entry) => containsKeyDeep(entry, key));
  if (!isObject(value)) return false;
  if (key in value) return true;
  return Object.values(value).some((entry) => containsKeyDeep(entry, key));
}

/**
 * The half of the requirements table that is true of EVERY route, not just a PDP: SD-C (one
 * ld+json script, one `@graph`), the `@context`, and SD-E's negative rules (`aggregateRating`
 * and `review` never appear, at any depth, on any page — FR-REV-007; phase 42 owns ratings).
 */
function routeAgnosticErrors(documents: readonly unknown[]): string[] {
  const errors: string[] = [];

  if (documents.length !== 1) {
    errors.push(
      `SD-C: expected exactly one ld+json script per page, found ${String(documents.length)}`,
    );
  }
  for (const [index, document] of documents.entries()) {
    if (!isObject(document)) {
      errors.push(`document ${String(index)}: not a JSON object`);
      continue;
    }
    if (document['@context'] !== 'https://schema.org') {
      errors.push(`document ${String(index)}: @context is not https://schema.org`);
    }
    const graph = document['@graph'];
    if (!Array.isArray(graph) || graph.length === 0) {
      errors.push(`document ${String(index)}: no @graph array (SD-C: one @graph per page)`);
    }
  }
  for (const property of FORBIDDEN_PROPERTIES) {
    if (containsKeyDeep(documents, property)) {
      errors.push(`forbidden property ${property} (SD-E — nothing we cannot show)`);
    }
  }
  for (const node of graphNodesOf(documents)) {
    const type = node['@type'];
    if (typeof type === 'string' && (FORBIDDEN_TYPES as readonly string[]).includes(type)) {
      errors.push(`forbidden @type ${type} (SD-E / SEO-013 — phase 42 owns ratings)`);
    }
  }
  return errors;
}

/** The per-fixture shape assertions on top of the generic requirements table. */
function fixtureErrors(kind: FixtureKind, documents: readonly unknown[]): string[] {
  const errors: string[] = [];
  const nodes = graphNodesOf(documents);
  const products = nodes.filter((node) => node['@type'] === 'Product');
  const groups = nodes.filter((node) => node['@type'] === 'ProductGroup');

  if (kind === 'CONTACT') {
    for (const type of ['ContactPage', 'Organization', 'BreadcrumbList']) {
      if (!nodes.some((node) => node['@type'] === type)) {
        errors.push(`CONTACT fixture: missing a ${type} node (§5.1.24 SEO names all three)`);
      }
    }
    const organization = nodes.find((node) => node['@type'] === 'Organization');
    if (organization !== undefined && !isObject(organization['contactPoint'])) {
      errors.push('CONTACT fixture: the Organization carries no contactPoint (§17.11.8)');
    }
    return errors;
  }

  if (kind === 'GROUP') {
    if (groups.length !== 1)
      errors.push(`GROUP fixture: expected 1 ProductGroup, found ${String(groups.length)}`);
    if (products.length !== 0) {
      errors.push(
        `GROUP fixture: standalone parent Product beside the ProductGroup (${String(products.length)})`,
      );
    }
    const hasVariant = groups[0]?.['hasVariant'];
    if (!Array.isArray(hasVariant) || hasVariant.length !== 3) {
      errors.push('GROUP fixture: expected exactly 3 hasVariant entries');
    }
  } else {
    if (products.length !== 1)
      errors.push(`${kind} fixture: expected 1 Product node, found ${String(products.length)}`);
    if (groups.length !== 0) errors.push(`${kind} fixture: unexpected ProductGroup`);
  }

  if (kind === 'SOLD') {
    const offer = products[0]?.['offers'];
    if (!isObject(offer)) {
      errors.push('SOLD fixture: missing offers');
    } else {
      if (offer['availability'] !== 'https://schema.org/SoldOut') {
        errors.push(
          `SOLD fixture: availability must be SoldOut, got ${String(offer['availability'])}`,
        );
      }
      // §17.11.3: priceValidUntil dropped ENTIRELY on SOLD_ARCHIVED; the price is retained
      // (the generic table already refuses a missing/zero price).
      if (containsKeyDeep(documents, 'priceValidUntil')) {
        errors.push('SOLD fixture: priceValidUntil must be dropped on SOLD_ARCHIVED');
      }
    }
  }
  return errors;
}

async function waitForServer(): Promise<void> {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  let lastError = 'no response yet';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE_URL}/healthz`);
      if (response.ok) return;
      lastError = `healthz ${String(response.status)}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error(
    `server did not become ready on ${BASE_URL} within ${String(BOOT_TIMEOUT_MS)}ms (${lastError})`,
  );
}

function startServer(): ChildProcess {
  // Next honours PORT; the non-default port means a developer's own :3000 server (or a
  // wedged one) can never collide with this check.
  const child = spawn('pnpm', ['--filter', '@repo/storefront', 'dev'], {
    // Forwarding the parent env to the child server (the run-seed-script.ts posture).
    // eslint-disable-next-line no-restricted-properties
    env: { ...process.env, PORT },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
    detached: process.platform !== 'win32',
  });
  child.stdout?.on('data', () => undefined);
  child.stderr?.on('data', (chunk: Buffer) => {
    const line = chunk.toString();
    // Surface real server errors; swallow the routine dev-server chatter.
    if (/error/i.test(line)) process.stderr.write(line);
  });
  return child;
}

function stopServer(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    // The pnpm→next process tree needs /T; a lone kill() would orphan the server.
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { shell: true });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

async function main(): Promise<number> {
  const server = startServer();
  let failures = 0;
  try {
    await waitForServer();

    for (const fixture of FIXTURES) {
      const url = `${BASE_URL}${fixture.path}`;
      const response = await fetch(url);
      if (!response.ok) {
        console.error(
          `FAIL ${fixture.label}: HTTP ${String(response.status)} (is the database seeded?)`,
        );
        failures += 1;
        continue;
      }
      const html = await response.text();
      const payloads = extractJsonLdPayloads(html);

      const documents: unknown[] = [];
      const errors: string[] = [];
      for (const [index, payload] of payloads.entries()) {
        try {
          documents.push(JSON.parse(payload));
        } catch (error) {
          errors.push(
            `ld+json ${String(index)}: unparseable JSON (${error instanceof Error ? error.message : String(error)})`,
          );
        }
      }

      // `validateJsonLdGraph` IS the PDP contract — it requires a Product or a ProductGroup,
      // which a contact page correctly has neither of. So a non-product route gets the
      // route-agnostic half of the same table (SD-C, @context, and the SD-E negative rules)
      // rather than a weakened version of the whole thing. The shared validator is left
      // untouched: it is the PDP phase's, and loosening it there would loosen it everywhere.
      errors.push(
        ...(fixture.kind === 'CONTACT'
          ? routeAgnosticErrors(documents)
          : validateJsonLdGraph(documents)),
      );
      errors.push(...fixtureErrors(fixture.kind, documents));

      if (errors.length === 0) {
        console.log(`PASS ${fixture.label} (${fixture.kind})`);
      } else {
        failures += 1;
        console.error(`FAIL ${fixture.label} (${fixture.kind}):`);
        for (const error of errors) console.error(`  - ${error}`);
      }
    }
  } catch (error) {
    console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
    failures += 1;
  } finally {
    stopServer(server);
  }

  if (failures === 0) console.log('structured-data check: all fixtures pass');
  return failures === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
