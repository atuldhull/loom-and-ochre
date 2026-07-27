import { deterministicEmbedding } from '@repo/adapter-local/deterministic-embedding';
import { pools } from '@repo/db';
import { createProductSimilarityRepository } from '@repo/db/repositories/product-similarity';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { inRollbackTx, makeListingWorld, type WorldProductSpec } from './helpers/listing-world';

/**
 * Phase 10C §6 — `findSimilarProducts` against a REAL Postgres with pgvector, no mocks.
 * (The phase file names `tests/integration/`; this repo's integration home is `tests/db/`
 * — the 07c "the tree's home wins" posture, flagged in the report.)
 *
 * Every test runs inside a rolled-back transaction (`inRollbackTx`) with a self-contained
 * world; the repository under test runs on the SAME transaction via its Executor seam.
 * Embeddings are REAL vectors from the deterministic dev adapter, so distances here are
 * the distances the seeded catalogue produces — nothing is stubbed.
 *
 * THE ORDERING TEST is the one that catches an inverted `<=>` (§2.3 rule 1): expected
 * order is computed IN JS from explicit cosine SIMILARITY (descending) — if the SQL
 * sorted by similarity instead of distance (or compared `>= 0.25` instead of `<= 0.25`),
 * the nearest/farthest assertions both fail.
 */

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

// ── Crafted inputs with known pairwise overlap (adapter weights: hex 3, cf 3, mat/tech 2,
// size 1 → shared-weight² over 27 gives the approximate similarity in the comment) ───────
const HEX = '#c98a2d';
const BASE_TAGS = [
  'colour-family:ochre',
  'material:handmade-paper',
  'technique:kachni-line-work',
  'size-class:medium',
];

const REF_VEC = deterministicEmbedding({ dominantHex: HEX, tags: BASE_TAGS });
/** Identical input — similarity 1.0. */
const NEAREST_VEC = deterministicEmbedding({ dominantHex: HEX, tags: [...BASE_TAGS] });
/** Size differs — ~0.96. */
const NEAR_VEC = deterministicEmbedding({
  dominantHex: HEX,
  tags: [
    'colour-family:ochre',
    'material:handmade-paper',
    'technique:kachni-line-work',
    'size-class:small',
  ],
});
/** Material differs — ~0.85. */
const MID_VEC = deterministicEmbedding({
  dominantHex: HEX,
  tags: [
    'colour-family:ochre',
    'material:cotton-cloth',
    'technique:kachni-line-work',
    'size-class:medium',
  ],
});
/** Material AND size differ — ~0.81 (still over the 0.75 threshold). */
const FOURTH_VEC = deterministicEmbedding({
  dominantHex: HEX,
  tags: [
    'colour-family:ochre',
    'material:cotton-cloth',
    'technique:kachni-line-work',
    'size-class:small',
  ],
});
/** Material and technique differ — ~0.70: a NEAR MISS, below the 0.75 threshold. */
const NEAR_MISS_VEC = deterministicEmbedding({
  dominantHex: HEX,
  tags: [
    'colour-family:ochre',
    'material:cotton-cloth',
    'technique:kalam-pen-work',
    'size-class:medium',
  ],
});
/** Nothing meaningful shared — ~0.04. */
const FAR_VEC = deterministicEmbedding({
  dominantHex: '#2c3e66',
  tags: [
    'colour-family:indigo',
    'material:tussar-silk',
    'technique:natural-dyeing',
    'size-class:medium',
  ],
});

function cosine(a: readonly number[], b: readonly number[]): number {
  return a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);
}

const REF: WorldProductSpec = { key: 'ref', embedding: REF_VEC };

describe('findSimilarProducts — candidate hygiene (§2.3 rule 2)', () => {
  it('given qualifying candidates beside SOLD_ARCHIVED / DRAFT / soft-deleted / NULL-embedding / other-L1 rows, when queried, then only the qualifiers return and never the current Product', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        REF,
        { key: 'q-nearest', embedding: NEAREST_VEC },
        { key: 'q-near', embedding: NEAR_VEC },
        { key: 'q-mid', embedding: MID_VEC },
        // Each of these is IDENTICAL to the reference except for its one disqualifier —
        // any one of them leaking in would outrank every legitimate candidate.
        { key: 'x-sold', embedding: NEAREST_VEC, availabilityType: 'SOLD_ARCHIVED' },
        { key: 'x-draft', embedding: NEAREST_VEC, status: 'DRAFT', mediaCount: 0 },
        { key: 'x-deleted', embedding: NEAREST_VEC, softDeleted: true },
        { key: 'x-no-embedding' },
        { key: 'x-other-l1', embedding: NEAREST_VEC, leaf: 'C' },
      ]);
      const repo = createProductSimilarityRepository(tx);
      const cards = await repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3);
      expect(cards.map((card) => card.slug)).toEqual([
        world.slugOf('q-nearest'),
        world.slugOf('q-near'),
        world.slugOf('q-mid'),
      ]);
      expect(cards.some((card) => card.isSold)).toBe(false);
      // Domain objects, never ORM rows: the price is a FORMATTED string (DM-01 at
      // presentment) and the image carries real alt text.
      expect(cards[0]?.price.startsWith('₹')).toBe(true);
      expect((cards[0]?.primaryImage.altText ?? '').length).toBeGreaterThan(10);
    });
  });

  it('given only TWO qualifying candidates, when queried for three, then the answer is [] — the module is omitted, never a two-card rail (FR-PDP-016)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        REF,
        { key: 'q-nearest', embedding: NEAREST_VEC },
        { key: 'q-near', embedding: NEAR_VEC },
      ]);
      const repo = createProductSimilarityRepository(tx);
      await expect(
        repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3),
      ).resolves.toEqual([]);
    });
  });

  it('given two qualifiers plus a candidate at similarity ~0.70, when queried, then the near miss does NOT round the rail up to three (the tier-1 threshold is real)', async () => {
    await inRollbackTx(async (tx) => {
      // Belt and braces on the constructed inputs before trusting the assertion.
      expect(cosine(REF_VEC, NEAR_MISS_VEC)).toBeLessThan(0.75);
      expect(cosine(REF_VEC, NEAR_MISS_VEC)).toBeGreaterThan(0.5);
      const world = await makeListingWorld(tx, [
        REF,
        { key: 'q-nearest', embedding: NEAREST_VEC },
        { key: 'q-near', embedding: NEAR_VEC },
        { key: 'x-near-miss', embedding: NEAR_MISS_VEC },
      ]);
      const repo = createProductSimilarityRepository(tx);
      await expect(
        repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3),
      ).resolves.toEqual([]);
    });
  });

  it('given a current Product whose OWN embedding is NULL, when queried, then [] — absent, never an error (§2.3 rule 2)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        { key: 'ref' }, // no embedding
        { key: 'q-nearest', embedding: NEAREST_VEC },
        { key: 'q-near', embedding: NEAR_VEC },
        { key: 'q-mid', embedding: MID_VEC },
      ]);
      const repo = createProductSimilarityRepository(tx);
      await expect(
        repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3),
      ).resolves.toEqual([]);
    });
  });

  it('given a SOLD_ARCHIVED current Product, when queried, then its rail is three AVAILABLE pieces (the "Close to the one that sold" read)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        { key: 'ref', embedding: REF_VEC, availabilityType: 'SOLD_ARCHIVED' },
        { key: 'q-nearest', embedding: NEAREST_VEC },
        { key: 'q-near', embedding: NEAR_VEC },
        { key: 'q-mid', embedding: MID_VEC },
      ]);
      const repo = createProductSimilarityRepository(tx);
      const cards = await repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3);
      expect(cards).toHaveLength(3);
      expect(cards.every((card) => !card.isSold)).toBe(true);
    });
  });
});

describe('findSimilarProducts — nearest, not farthest (§2.3 rule 1: the inverted-<=> catcher)', () => {
  it('given FOUR qualifying candidates at graded distances, when queried for three, then the order is the JS-computed similarity DESCENDING and the fourth-nearest is dropped', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        REF,
        // Deliberately inserted in scrambled order — the DB must sort, not the fixture.
        { key: 'c-fourth', embedding: FOURTH_VEC },
        { key: 'c-nearest', embedding: NEAREST_VEC },
        { key: 'c-mid', embedding: MID_VEC },
        { key: 'c-near', embedding: NEAR_VEC },
        { key: 'c-far', embedding: FAR_VEC }, // an obvious far one — never in the rail
      ]);
      // The expected order comes from explicit SIMILARITY, computed here, descending.
      const bySimilarityDesc = [
        { key: 'c-nearest', sim: cosine(REF_VEC, NEAREST_VEC) },
        { key: 'c-near', sim: cosine(REF_VEC, NEAR_VEC) },
        { key: 'c-mid', sim: cosine(REF_VEC, MID_VEC) },
        { key: 'c-fourth', sim: cosine(REF_VEC, FOURTH_VEC) },
      ].sort((a, b) => b.sim - a.sim);
      // All four genuinely qualify; the far one genuinely does not.
      for (const entry of bySimilarityDesc) expect(entry.sim).toBeGreaterThan(0.75);
      expect(cosine(REF_VEC, FAR_VEC)).toBeLessThan(0.75);

      const repo = createProductSimilarityRepository(tx);
      const cards = await repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3);
      expect(cards.map((card) => card.slug)).toEqual(
        bySimilarityDesc.slice(0, 3).map((entry) => world.slugOf(entry.key)),
      );
    });
  });
});

describe('findSimilarProducts — tier 0, the sibling (§2.3 rule 4 / §7.25)', () => {
  it('given a FORWARD sibling link, when queried, then the sibling is PREPENDED (no similarity requirement) and the rail is still exactly three', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        { ...REF, siblingOfKey: 'sib' },
        // The sibling is visually UNLIKE the reference (far vector) and on the other leaf:
        // tier 0 is a relationship, not a distance.
        { key: 'sib', embedding: FAR_VEC, leaf: 'B' },
        { key: 'q-nearest', embedding: NEAREST_VEC },
        { key: 'q-near', embedding: NEAR_VEC },
        { key: 'q-mid', embedding: MID_VEC },
      ]);
      const repo = createProductSimilarityRepository(tx);
      const cards = await repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3);
      expect(cards.map((card) => card.slug)).toEqual([
        world.slugOf('sib'),
        world.slugOf('q-nearest'),
        world.slugOf('q-near'),
      ]);
    });
  });

  it('given a REVERSE sibling link (the other Product points at the current one), when queried, then the sibling is prepended all the same', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        REF,
        { key: 'sib', embedding: FAR_VEC, leaf: 'B', siblingOfKey: 'ref' },
        { key: 'q-nearest', embedding: NEAREST_VEC },
        { key: 'q-near', embedding: NEAR_VEC },
        { key: 'q-mid', embedding: MID_VEC },
      ]);
      const repo = createProductSimilarityRepository(tx);
      const cards = await repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3);
      expect(cards.map((card) => card.slug)).toEqual([
        world.slugOf('sib'),
        world.slugOf('q-nearest'),
        world.slugOf('q-near'),
      ]);
    });
  });

  it('given a sibling that is ALSO the nearest vector match, when queried, then it appears once, first — deduped, still exactly three', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        { ...REF, siblingOfKey: 'q-nearest' },
        { key: 'q-nearest', embedding: NEAREST_VEC },
        { key: 'q-near', embedding: NEAR_VEC },
        { key: 'q-mid', embedding: MID_VEC },
      ]);
      const repo = createProductSimilarityRepository(tx);
      const cards = await repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3);
      expect(cards.map((card) => card.slug)).toEqual([
        world.slugOf('q-nearest'),
        world.slugOf('q-near'),
        world.slugOf('q-mid'),
      ]);
      expect(new Set(cards.map((card) => card.id)).size).toBe(3);
    });
  });

  it('given a SOLD sibling, when queried, then it does not qualify and three vector matches return instead (no sold Piece in any rail)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        { ...REF, siblingOfKey: 'sib-sold' },
        { key: 'sib-sold', embedding: NEAREST_VEC, availabilityType: 'SOLD_ARCHIVED' },
        { key: 'q-nearest', embedding: NEAREST_VEC },
        { key: 'q-near', embedding: NEAR_VEC },
        { key: 'q-mid', embedding: MID_VEC },
      ]);
      const repo = createProductSimilarityRepository(tx);
      const cards = await repo.findSimilarProducts(world.productIdByKey.get('ref') ?? '', 3);
      expect(cards.map((card) => card.slug)).toEqual([
        world.slugOf('q-nearest'),
        world.slugOf('q-near'),
        world.slugOf('q-mid'),
      ]);
    });
  });
});

describe('the HNSW index (§6 — plan assertion)', () => {
  /**
   * SKIPPED in the routine suite, deliberately — and §6 sanctions exactly this ("or skip
   * it and say so"), forbidding only the `SET enable_seqscan = off` fake. Measured on this
   * machine (pg17 + pgvector, ANALYZE run inside the transaction): the planner keeps
   * choosing a seq scan over `product_embedding_hnsw` at 150, 800, 2,000 and 3,000
   * embedded fixture rows — a top-30 heapsort over a few thousand rows genuinely costs
   * less than an HNSW walk — and flips to `Index Scan using product_embedding_hnsw` at
   * ~5,000 rows, which takes ~25 s of HNSW insert work per run: too slow and too close to
   * the cost-model knife edge for a test that must never flake. The index's USABILITY was
   * proven by hand at 5,000 rows (plan recorded in the 10C report); run this any time with
   * HNSW_PLAN_TEST=1.
   */
  // A test-runner opt-in toggle, not application config — the same sanctioned read the
  // seed spawn helper carries (tests/db/seed/run-seed-script.ts); @repo/env never sees it.
  // eslint-disable-next-line no-restricted-properties
  it.runIf(process.env['HNSW_PLAN_TEST'] === '1')(
    'given ~5,200 embedded Products, when the bare KNN runs, then the plan uses product_embedding_hnsw',
    { timeout: 300_000 },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [REF]);
        await tx.execute(sql`
          INSERT INTO "Product" ("id","slug","title","availabilityType","categoryId",
            "leadTimeDays","restockPolicy","hsCode","countryOfOrigin","materialsDeclaration",
            "isHandmadeDeclaration","netWeightGrams","customsValueUsdMinor","status",
            "publishedAt","embedding")
          SELECT gen_random_uuid(), 'hnsw-fixture-' || i, 'HNSW fixture ' || i,
            'ONE_OF_A_KIND', ${world.leafAId}, 2, 'NEVER', '97011090', 'IN',
            'pigments on paper', true, 100, 1000, 'PUBLISHED', now(), vec.v
          FROM generate_series(1, 5200) AS i
          CROSS JOIN LATERAL (
            SELECT ('[' || string_agg((random()*2-1)::text, ',') || ']')::vector(768) AS v
            FROM generate_series(1, 768) g
            WHERE i = i
          ) vec
        `);
        await tx.execute(sql`ANALYZE "Product"`);
        const refVectorText = `[${REF_VEC.join(',')}]`;
        const plan = await tx.execute(sql`
          EXPLAIN (COSTS OFF)
          SELECT c."id" FROM "Product" c
          ORDER BY c."embedding" <=> ${refVectorText}::vector ASC
          LIMIT 30
        `);
        const planText = plan.rows.map((row) => JSON.stringify(row)).join('\n');
        expect(planText).toContain('product_embedding_hnsw');
      });
    },
  );
});
