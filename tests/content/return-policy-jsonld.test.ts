import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildMerchantReturnPolicy } from '@repo/core';
import { pools } from '@repo/db';
import { createSettingsRepository } from '@repo/db/repositories/settings';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { inRollbackTx } from '../db/helpers/listing-world';

/**
 * Phase 12D §6 — the `MerchantReturnPolicy` emitter (§2.5, AC 8):
 *
 *  - `merchantReturnDays` comes from the `returnWindowDays` `Setting` ROW (change it → the
 *    output changes) — never a hard-coded 14;
 *  - a MISSING row yields null (the caller then OMITS the block — a number the studio has
 *    not promised is never guessed) and does not throw;
 *  - the SAME emitter serves the PDP and `/pages/returns` — one `buildMerchantReturnPolicy`,
 *    and exactly ONE source file in the whole repo spells the `'MerchantReturnPolicy'` type.
 *
 * The Setting mutations run inside a rolled-back transaction so the live seeded row (14)
 * is never actually disturbed and parallel specs never see the 21.
 */

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('MerchantReturnPolicy from the returnWindowDays Setting (phase 12D §2.5)', () => {
  it('given the Setting row changes 14 → 21, when read at render, then the JSON-LD says 21', async () => {
    await inRollbackTx(async (tx) => {
      const repo = createSettingsRepository(tx);

      const seeded = await repo.getReturnWindowDays();
      expect(seeded).toBe(14); // the phase-5 seed — a row, not a constant

      await tx.execute(
        sql`UPDATE "Setting" SET "valueJson" = '21'::jsonb
            WHERE "scope" = 'GLOBAL' AND "key" = 'returnWindowDays'`,
      );
      const changed = await repo.getReturnWindowDays();
      expect(changed).toBe(21);

      // The output follows the row — no constant anywhere in the path.
      if (changed === null) throw new Error('unreachable');
      const node = buildMerchantReturnPolicy(changed);
      expect(node['merchantReturnDays']).toBe(21);
      expect(node['@type']).toBe('MerchantReturnPolicy');
      expect(node['returnPolicyCategory']).toBe(
        'https://schema.org/MerchantReturnFiniteReturnWindow',
      );
    });
  });

  it('given the Setting row is MISSING, when read, then null comes back (the block is omitted) and nothing throws', async () => {
    await inRollbackTx(async (tx) => {
      const repo = createSettingsRepository(tx);
      await tx.execute(
        sql`DELETE FROM "Setting" WHERE "scope" = 'GLOBAL' AND "key" = 'returnWindowDays'`,
      );
      await expect(repo.getReturnWindowDays()).resolves.toBeNull();
    });
  });

  it('given a non-numeric valueJson, when read, then it is treated as absent — never coerced into a promise', async () => {
    await inRollbackTx(async (tx) => {
      const repo = createSettingsRepository(tx);
      await tx.execute(
        sql`UPDATE "Setting" SET "valueJson" = '"fourteen"'::jsonb
            WHERE "scope" = 'GLOBAL' AND "key" = 'returnWindowDays'`,
      );
      await expect(repo.getReturnWindowDays()).resolves.toBeNull();
    });
  });

  it('given the euResponsiblePerson row (OQ-04), when present-with-name-and-address, then branch (a); anything less is absent', async () => {
    await inRollbackTx(async (tx) => {
      const repo = createSettingsRepository(tx);

      // Phase 5 seeded the ROW with JSON null (a BLOCKED OQ-04 field, repo-state) — the
      // 12D phase file's "probably not seeded" was stale; the tree wins. A null value is
      // ABSENT, so branch (b) is live today.
      await expect(repo.getEuResponsiblePerson()).resolves.toBeNull();

      // "{}" and empty strings are ABSENT — a half-filled row never renders half a person.
      await tx.execute(
        sql`UPDATE "Setting" SET "valueJson" = '{}'::jsonb
            WHERE "scope" = 'GLOBAL' AND "key" = 'euResponsiblePerson'`,
      );
      await expect(repo.getEuResponsiblePerson()).resolves.toBeNull();

      await tx.execute(
        sql`UPDATE "Setting" SET "valueJson" = '{"name": "", "address": ""}'::jsonb
            WHERE "scope" = 'GLOBAL' AND "key" = 'euResponsiblePerson'`,
      );
      await expect(repo.getEuResponsiblePerson()).resolves.toBeNull();

      // A real name AND a real address → branch (a), read from the row, no deploy.
      await tx.execute(
        sql`UPDATE "Setting"
            SET "valueJson" = '{"name": "Example EU Compliance BV", "address": "Keizersgracht 1, Amsterdam"}'::jsonb
            WHERE "scope" = 'GLOBAL' AND "key" = 'euResponsiblePerson'`,
      );
      await expect(repo.getEuResponsiblePerson()).resolves.toEqual({
        name: 'Example EU Compliance BV',
        address: 'Keizersgracht 1, Amsterdam',
      });
    });
  });

  it('given the whole repo, when grepped, then exactly ONE source file spells the MerchantReturnPolicy type — the shared emitter', () => {
    const roots = ['packages', 'apps', 'db', 'adapters', 'sanity', 'scripts'];
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        if (entry === 'node_modules' || entry === '.next' || entry === 'dist') continue;
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.(ts|tsx)$/.test(entry) || /\.test\.(ts|tsx)$/.test(entry)) continue;
        if (readFileSync(full, 'utf8').includes("'MerchantReturnPolicy'")) offenders.push(full);
      }
    };
    for (const root of roots) walk(join(REPO_ROOT, root));
    expect(offenders.map((f) => relative(REPO_ROOT, f).replaceAll('\\', '/'))).toEqual([
      'packages/core/src/seo/product-jsonld.ts',
    ]);

    // And both consumers call that one builder: the PDP graph and the /pages/returns route.
    const pdpEmitter = readFileSync(
      join(REPO_ROOT, 'packages/core/src/seo/product-jsonld.ts'),
      'utf8',
    );
    expect(pdpEmitter).toContain('hasMerchantReturnPolicy: buildMerchantReturnPolicy(');
    const returnsRoute = readFileSync(
      join(
        REPO_ROOT,
        'apps/storefront/src/app/(storefront)/pages/[slug]/_components/return-policy-jsonld.tsx',
      ),
      'utf8',
    );
    expect(returnsRoute).toContain('buildMerchantReturnPolicy(');
    expect(returnsRoute).not.toContain("'MerchantReturnPolicy'");
  });
});
