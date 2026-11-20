import { readFileSync } from 'node:fs';
import path from 'node:path';

import { db, pools } from '@repo/db';
import { createCatalogListingRepository } from '@repo/db/repositories/catalog-listing';
import { category, product } from '@repo/db/schema';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { inRollbackTx, listingQuery, makeListingWorld } from './helpers/listing-world';
import { runSeedScript } from './seed/run-seed-script';

/**
 * Phase 7B ACs 4–9 — facet logic, counts and the zero-count table, against a real Postgres.
 * Worlds are built inside rolled-back transactions; the seed supplies the closed Tag
 * vocabulary the worlds link to (and AC 8's nine-types assertion).
 */

const LONG = 120_000;

beforeAll(() => {
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, LONG);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('facet combination logic (AC 4 — FLOW-02: OR within, AND across)', () => {
  it(
    'given material=canvas,silk, when listed, then canvas UNION silk returns; adding room=pooja-room INTERSECTS',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'canvas-only', tags: [{ type: 'material', slug: 'canvas' }] },
          { key: 'silk-only', tags: [{ type: 'material', slug: 'silk' }] },
          {
            key: 'canvas-pooja',
            tags: [
              { type: 'material', slug: 'canvas' },
              { type: 'room', slug: 'pooja-room' },
            ],
          },
          { key: 'paper-only', tags: [{ type: 'material', slug: 'handmade-paper' }] },
        ]);
        const repo = createCatalogListingRepository(tx);
        const scope = { kind: 'SUBCATEGORY', categoryId: world.leafAId } as const;

        const union = await repo.listProducts(
          listingQuery(scope, { facetValues: { material: ['canvas', 'silk'] } }),
        );
        expect(union.cards.map((card) => card.slug).sort()).toEqual(
          [
            world.slugOf('canvas-only'),
            world.slugOf('silk-only'),
            world.slugOf('canvas-pooja'),
          ].sort(),
        );

        const intersected = await repo.listProducts(
          listingQuery(scope, {
            facetValues: { material: ['canvas', 'silk'], room: ['pooja-room'] },
          }),
        );
        expect(intersected.cards.map((card) => card.slug)).toEqual([world.slugOf('canvas-pooja')]);
      });
    },
  );
});

describe('facet counts (AC 5 — FR-SRCH-002/003)', () => {
  it(
    'given colour-family=indigo selected, when the colour-family counts compute, then ochre counts (ochre AND every OTHER filter) — the facet excludes its own selections — and a count of 1 yields exactly 1 card',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          {
            key: 'indigo-a',
            tags: [
              { type: 'colour-family', slug: 'indigo' },
              { type: 'material', slug: 'silk' },
            ],
          },
          { key: 'ochre-b', tags: [{ type: 'colour-family', slug: 'ochre' }] },
          {
            key: 'indigo-ochre-c',
            tags: [
              { type: 'colour-family', slug: 'indigo' },
              { type: 'colour-family', slug: 'ochre' },
            ],
          },
        ]);
        const repo = createCatalogListingRepository(tx);
        const scope = { kind: 'SUBCATEGORY', categoryId: world.leafAId } as const;

        const result = await repo.listProducts(
          listingQuery(scope, { facetValues: { 'colour-family': ['indigo'] } }),
        );
        expect(result.totalCount).toBe(2); // indigo-a + indigo-ochre-c

        const colourGroup = result.facetGroups.find((group) => group.param === 'colour-family');
        const ochre = colourGroup?.values.find((value) => value.value === 'ochre');
        // Self-excluding (FR-SRCH-002): ochre AND (no other filters) = 2 (ochre-b +
        // indigo-ochre-c) — NOT (indigo AND ochre) = 1.
        expect(ochre?.count).toBe(2);
        const indigo = colourGroup?.values.find((value) => value.value === 'indigo');
        expect(indigo?.count).toBe(2);
        expect(indigo?.isSelected).toBe(true);

        // FR-SRCH-003: a count of 1 yields exactly one card when selected — never rounded.
        const materialGroup = result.facetGroups.find((group) => group.param === 'material');
        const silk = materialGroup?.values.find((value) => value.value === 'silk');
        expect(silk?.count).toBe(1);
        const silkSelected = await repo.listProducts(
          listingQuery(scope, {
            facetValues: { 'colour-family': ['indigo'], material: ['silk'] },
          }),
        );
        expect(silkSelected.cards).toHaveLength(1);
        expect(silkSelected.cards[0]?.slug).toBe(world.slugOf('indigo-a'));
      });
    },
  );
});

describe('the zero-count table (AC 6 — §6.4.2/§6.4.3)', () => {
  it(
    'given a one-Product leaf, when the groups compute, then Availability/Price/Colour/Size come back complete with count-0 values disabled, Material hides its zeros, and Room/Gifting/Care groups hide entirely at zero',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          {
            key: 'lone',
            availabilityType: 'ONE_OF_A_KIND',
            isGiftable: false,
            priceMinor: 500000n, // band 3000-7500
            tags: [
              { type: 'material', slug: 'canvas' },
              { type: 'colour-family', slug: 'indigo' },
              { type: 'size-class', slug: 'medium' },
              { type: 'price-band', slug: '3000-7500' },
            ],
          },
        ]);
        const repo = createCatalogListingRepository(tx);
        const result = await repo.listProducts(
          listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId }),
        );
        const byParam = new Map(result.facetGroups.map((group) => [group.param, group]));

        // Shown-disabled groups return their COMPLETE closed list with zeros disabled.
        const availability = byParam.get('availability');
        expect(availability?.values.map((value) => value.value)).toEqual([
          'one-of-a-kind',
          'limited-stock',
          'made-to-order',
          'pre-order',
          'sold-archived',
        ]);
        expect(
          availability?.values.map((value) => `${value.value}=${String(value.count)}`),
        ).toEqual([
          'one-of-a-kind=1',
          'limited-stock=0',
          'made-to-order=0',
          'pre-order=0',
          'sold-archived=0',
        ]);
        for (const value of availability?.values ?? []) {
          expect(value.disabled, value.value).toBe(value.count === 0);
        }

        const bands = byParam.get('price-band');
        expect(bands?.values).toHaveLength(6);
        expect(bands?.values.filter((value) => value.count === 0)).toHaveLength(5);
        for (const value of bands?.values ?? []) {
          expect(value.disabled, value.value).toBe(value.count === 0);
        }
        expect(byParam.get('colour-family')?.values).toHaveLength(10);
        expect(byParam.get('size-class')?.values).toHaveLength(5);
        expect(byParam.get('orientation')?.values).toHaveLength(3);

        // Material/Technique HIDE zero values on an L1/L2 scope (shown-disabled only on ALL).
        expect(byParam.get('material')?.values.map((value) => value.value)).toEqual(['canvas']);
        expect(byParam.has('technique')).toBe(false); // every value 0 ⇒ the group is absent

        // Hidden groups: no zero value ever renders; an all-zero group is absent.
        expect(byParam.has('room')).toBe(false);
        expect(byParam.has('occasion')).toBe(false);
        expect(byParam.has('care')).toBe(false);
        expect(byParam.has('gifting')).toBe(false); // the one Product is isGiftable=false

        // Under-3 belongs to a `toys` scope only — never on a tradition leaf (AMENDMENT-02).
        expect(byParam.has('under-3')).toBe(false);
      });
    },
  );

  it(
    'given the ALL scope, when the groups compute, then Material and Technique are shown-disabled (the full closed lists), and no hidden-policy group carries a zero-count value',
    { timeout: LONG },
    async () => {
      const repo = createCatalogListingRepository();
      const result = await repo.listProducts(listingQuery({ kind: 'ALL' }));
      const byParam = new Map(result.facetGroups.map((group) => [group.param, group]));

      expect(byParam.get('material')?.values).toHaveLength(9);
      expect(byParam.get('technique')?.values).toHaveLength(8);
      for (const value of byParam.get('material')?.values ?? []) {
        expect(value.disabled, value.value).toBe(value.count === 0);
      }
      // Orientation is offered on every scope, ALL included (US launch: buyers filter by it).
      expect(byParam.has('orientation')).toBe(true);
      expect(byParam.has('under-3')).toBe(false);
      // Hidden-policy groups only ever render values that exist.
      for (const param of ['room', 'occasion', 'gifting', 'care'] as const) {
        for (const value of byParam.get(param)?.values ?? []) {
          expect(value.count, `${param}:${value.value}`).toBeGreaterThan(0);
        }
      }
    },
  );
});

describe('the under-3 facet (AC 7 — TSG-03, dormant at launch)', () => {
  it(
    'given test-local toys rows, when under-3=true filters, then hasLoosePartsDeclaration=true (with NO care tag), age 18 and NULL age are all excluded — and the group exists only under the toys scope',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        // The reserved `toys` slug has no live rows at launch (AMENDMENT-02 §2) — these exist
        // only inside this rolled-back transaction.
        const world = await makeListingWorld(
          tx,
          [
            // No `care` tag anywhere on this Product — the predicate must not need one.
            { key: 'small-parts', hasLoosePartsDeclaration: true, ageSuitabilityMonths: 48 },
            { key: 'age-18', hasLoosePartsDeclaration: false, ageSuitabilityMonths: 18 },
            { key: 'age-unrecorded', hasLoosePartsDeclaration: false, ageSuitabilityMonths: null },
            { key: 'safe', hasLoosePartsDeclaration: false, ageSuitabilityMonths: 36 },
          ],
          { l1Slug: 'toys' },
        );
        const repo = createCatalogListingRepository(tx);
        const scope = { kind: 'SUBCATEGORY', categoryId: world.leafAId } as const;

        const filtered = await repo.listProducts(
          listingQuery(scope, { facetValues: { 'under-3': ['true'] } }),
        );
        expect(filtered.cards.map((card) => card.slug)).toEqual([world.slugOf('safe')]);

        // The dormant machinery reactivates the day a toys leaf returns: the group appears
        // under the toys scope, with the TRUE count.
        const groups = await repo.listProducts(listingQuery(scope));
        const underThree = groups.facetGroups.find((group) => group.param === 'under-3');
        expect(underThree).toBeDefined();
        expect(underThree?.values).toEqual([
          {
            value: 'true',
            label: 'Suitable for under 3',
            count: 1,
            isSelected: false,
            disabled: false,
          },
        ]);
      });
    },
  );

  it('the phase code never reads the withdrawn care tag', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'db', 'repositories', 'catalog-listing.ts'),
      'utf8',
    );
    expect(source.includes('not-suitable-under-3')).toBe(false);
  });
});

describe('gifting and the nine Tag types (AC 8)', () => {
  it(
    'given the seeded vocabulary, when DISTINCT type is read, then exactly the nine canon types exist — no gifting, orientation or under-3 Tag was added',
    { timeout: LONG },
    async () => {
      // ORDER BY the TEXT of the enum — an enum column orders by declaration order.
      const result = await db.execute(
        sql`SELECT DISTINCT "type"::text AS "type" FROM "Tag" ORDER BY 1`,
      );
      const types = (result.rows as { type: string }[]).map((row) => row.type);
      expect(types).toEqual([
        'availability-type',
        'care',
        'colour-family',
        'material',
        'occasion',
        'price-band',
        'room',
        'size-class',
        'technique',
      ]);
    },
  );

  it(
    'given a gift-ready tick, when listed, then only isGiftable=true Products return — from the column, never a Tag',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'giftable', isGiftable: true },
          { key: 'not-giftable', isGiftable: false },
        ]);
        const repo = createCatalogListingRepository(tx);
        const result = await repo.listProducts(
          listingQuery(
            { kind: 'SUBCATEGORY', categoryId: world.leafAId },
            { facetValues: { gifting: ['gift-ready'] } },
          ),
        );
        expect(result.cards.map((card) => card.slug)).toEqual([world.slugOf('giftable')]);
        const group = (
          await repo.listProducts(listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId }))
        ).facetGroups.find((g) => g.param === 'gifting');
        expect(group?.values).toEqual([
          {
            value: 'gift-ready',
            label: 'Gift-ready',
            count: 1,
            isSelected: false,
            disabled: false,
          },
        ]);
      });
    },
  );
});

describe('orientation (AC 9 — derived, never a Tag)', () => {
  it(
    'given 600x590, 600x400 and 400x600 pieces, when orientation filters, then they are square, landscape and portrait — and the group exists on L1/L2 scopes and on ALL',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [
          { key: 'squareish', dimensionsMm: { w: 600, h: 590, d: 2 } },
          { key: 'wide', dimensionsMm: { w: 600, h: 400, d: 2 } },
          { key: 'tall', dimensionsMm: { w: 400, h: 600, d: 2 } },
        ]);
        const repo = createCatalogListingRepository(tx);
        const leafScope = { kind: 'SUBCATEGORY', categoryId: world.leafAId } as const;

        for (const [value, key] of [
          ['square', 'squareish'],
          ['landscape', 'wide'],
          ['portrait', 'tall'],
        ] as const) {
          const result = await repo.listProducts(
            listingQuery(leafScope, { facetValues: { orientation: [value] } }),
          );
          expect(
            result.cards.map((card) => card.slug),
            value,
          ).toEqual([world.slugOf(key)]);
        }

        const onLeaf = await repo.listProducts(listingQuery(leafScope));
        const group = onLeaf.facetGroups.find((g) => g.param === 'orientation');
        expect(group?.values.map((value) => `${value.value}=${String(value.count)}`)).toEqual([
          'landscape=1',
          'portrait=1',
          'square=1',
        ]);

        const onCategory = await repo.listProducts(
          listingQuery({ kind: 'CATEGORY', categoryId: world.l1Id }),
        );
        expect(onCategory.facetGroups.some((g) => g.param === 'orientation')).toBe(true);

        const onAll = await repo.listProducts(listingQuery({ kind: 'ALL' }));
        expect(onAll.facetGroups.some((g) => g.param === 'orientation')).toBe(true);
      });
    },
  );
});

describe('visibility of hidden statuses inside facet counts (AC 2 belt-and-braces)', () => {
  it(
    'given a soft-deleted Category with a PUBLISHED Product, when listed under ALL, then the Product is not visible (the 4d posture)',
    { timeout: LONG },
    async () => {
      await inRollbackTx(async (tx) => {
        const world = await makeListingWorld(tx, [{ key: 'orphaned' }]);
        await tx
          .update(category)
          .set({ deletedAt: new Date(), deleteReason: '7B visibility test' })
          .where(sql`${category.id} = ${world.leafAId}`);
        const repo = createCatalogListingRepository(tx);
        const result = await repo.listProducts(
          listingQuery({ kind: 'SUBCATEGORY', categoryId: world.leafAId }),
        );
        expect(result.totalCount).toBe(0);
        expect(result.cards).toEqual([]);
        // And the Product row itself is untouched — only its Category is gone.
        const rows = await tx
          .select({ id: product.id })
          .from(product)
          .where(sql`${product.id} = ${world.productIdByKey.get('orphaned') ?? ''}`);
        expect(rows).toHaveLength(1);
      });
    },
  );
});
