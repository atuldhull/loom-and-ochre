import { newId } from '@repo/core';
import { dbUnpooled, pools } from '@repo/db';
import {
  createRedirect,
  RedirectExistsError,
  RedirectInputInvalidError,
  RedirectLoopError,
  RedirectSelfError,
  RedirectSoldPieceError,
} from '@repo/db/repositories/redirect';
import { auditLog, product, redirect } from '@repo/db/schema';
import { and, count, eq, inArray, isNull, like } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import type { Tx } from '@repo/db/human-codes';

import { makeProductFixture } from './helpers/product-fixture';
import { inRollbackTx } from './helpers/listing-world';

/**
 * Phase 15d §6 — `createRedirect` against the REAL Postgres (§6: real database, no mocks).
 *
 * These are the guarantees that cannot be proven against a mock: the chain rewrites and the
 * `AuditLog` row landing in the SAME transaction, the whole thing DISAPPEARING when the audit
 * write throws (_context §6 rule 8), and every refusal happening before any write so the row
 * count is genuinely unchanged.
 *
 * 15a and 15b already ruled that `tests/integration/seo/*` splits this way: the DB half lives
 * beside the other `tests/db` integration specs (it needs their harness and their timeout), and
 * the HTTP half — the 301 on the wire, the 410, the sold PDP — is Playwright's, in
 * `apps/storefront/e2e/seo-redirects.spec.ts`, because only a server can answer a status code.
 *
 * Every spec runs inside `inRollbackTx`, so nothing survives the file and no parallel worker
 * sees a row of ours.
 */

const LONG = 120_000;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

/** How many live `Redirect` rows this spec's own namespace holds. Never a global count: other */
/** workers are inserting at the same time. */
async function liveCount(tx: Tx, namespace: string): Promise<number> {
  const rows = await tx
    .select({ n: count() })
    .from(redirect)
    .where(and(like(redirect.fromPath, `/${namespace}/%`), isNull(redirect.deletedAt)));
  return rows[0]?.n ?? 0;
}

async function livePairs(tx: Tx, namespace: string): Promise<Record<string, string>> {
  const rows = await tx
    .select({ fromPath: redirect.fromPath, toPath: redirect.toPath })
    .from(redirect)
    .where(and(like(redirect.fromPath, `/${namespace}/%`), isNull(redirect.deletedAt)));
  return Object.fromEntries(rows.map((row) => [row.fromPath, row.toPath]));
}

async function auditRowsFor(tx: Tx, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return tx
    .select({
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      action: auditLog.action,
      reason: auditLog.reason,
      afterJson: auditLog.afterJson,
    })
    .from(auditLog)
    .where(inArray(auditLog.entityId, [...ids]));
}

describe('RD-2 — the write path collapses chains inside ONE transaction', () => {
  it(
    'given a->b, when b->c is written, then a reads a->c and NO chain exists in the table',
    { timeout: LONG },
    async () => {
      const ns = `t15d-${newId().slice(0, 8)}`;
      await inRollbackTx(async (tx) => {
        await createRedirect(tx, {
          fromPath: `/${ns}/a`,
          toPath: `/${ns}/b`,
          reason: 'I renamed this piece.',
        });
        await createRedirect(tx, {
          fromPath: `/${ns}/b`,
          toPath: `/${ns}/c`,
          reason: 'And renamed it again.',
        });

        const pairs = await livePairs(tx, ns);
        expect(pairs).toStrictEqual({
          [`/${ns}/a`]: `/${ns}/c`,
          [`/${ns}/b`]: `/${ns}/c`,
        });
        // SEO-18: the assertion that matters is the ABSENCE of a chain — no live row's target
        // is itself a live row's source.
        const sources = new Set(Object.keys(pairs));
        for (const target of Object.values(pairs)) expect(sources.has(target)).toBe(false);
      });
    },
  );

  it(
    'given TWO branches a->b and x->b, when b->c is written, then BOTH collapse',
    { timeout: LONG },
    async () => {
      const ns = `t15d-${newId().slice(0, 8)}`;
      await inRollbackTx(async (tx) => {
        for (const source of ['a', 'x']) {
          await createRedirect(tx, {
            fromPath: `/${ns}/${source}`,
            toPath: `/${ns}/b`,
            reason: 'Two old addresses, one piece.',
          });
        }
        const result = await createRedirect(tx, {
          fromPath: `/${ns}/b`,
          toPath: `/${ns}/c`,
          reason: 'Renamed once more.',
        });

        expect([...result.rewritten].map((row) => row.fromPath).sort()).toStrictEqual([
          `/${ns}/a`,
          `/${ns}/x`,
        ]);
        expect(await livePairs(tx, ns)).toStrictEqual({
          [`/${ns}/a`]: `/${ns}/c`,
          [`/${ns}/x`]: `/${ns}/c`,
          [`/${ns}/b`]: `/${ns}/c`,
        });
      });
    },
  );
});

describe('RD-3 / RD-5 — every refusal happens BEFORE any write', () => {
  it(
    'given a self-reference, then REDIRECT_SELF and the row count is unchanged',
    { timeout: LONG },
    async () => {
      const ns = `t15d-${newId().slice(0, 8)}`;
      await inRollbackTx(async (tx) => {
        const before = await liveCount(tx, ns);
        await expect(
          createRedirect(tx, { fromPath: `/${ns}/a`, toPath: `/${ns}/a`, reason: 'Nonsense.' }),
        ).rejects.toBeInstanceOf(RedirectSelfError);
        expect(await liveCount(tx, ns)).toBe(before);
      });
    },
  );

  it(
    'given a loop, then REDIRECT_LOOP and the row count is unchanged',
    { timeout: LONG },
    async () => {
      const ns = `t15d-${newId().slice(0, 8)}`;
      await inRollbackTx(async (tx) => {
        await createRedirect(tx, {
          fromPath: `/${ns}/b`,
          toPath: `/${ns}/a`,
          reason: 'The first move.',
        });
        const before = await liveCount(tx, ns);

        await expect(
          createRedirect(tx, { fromPath: `/${ns}/a`, toPath: `/${ns}/b`, reason: 'Back again.' }),
        ).rejects.toBeInstanceOf(RedirectLoopError);

        expect(await liveCount(tx, ns)).toBe(before);
      });
    },
  );

  it(
    'given a fromPath on a SOLD_ARCHIVED Product, then REDIRECT_SOLD_PIECE and nothing is written (RD-5)',
    { timeout: LONG },
    async () => {
      // A sold PDP is the provenance record of a real object somebody owns. RD-5 says
      // "forbidden in writing" — this is that sentence, in code, because the future contractor
      // who redirects it away will be helpful, confident and wrong.
      const fixture = await makeProductFixture();
      const productSlug = `indigo-fields-no-7-${fixture.suffix}`;
      try {
        const ns = `t15d-${newId().slice(0, 8)}`;
        await inRollbackTx(async (tx) => {
          await tx
            .update(product)
            .set({ availabilityType: 'SOLD_ARCHIVED' })
            .where(eq(product.id, fixture.ids.productId));

          const before = await liveCount(tx, ns);
          await expect(
            createRedirect(tx, {
              fromPath: `/products/${productSlug}`,
              toPath: `/${ns}/somewhere-else`,
              reason: 'Tidying up.',
            }),
          ).rejects.toBeInstanceOf(RedirectSoldPieceError);

          expect(await liveCount(tx, ns)).toBe(before);
          const rows = await tx
            .select({ fromPath: redirect.fromPath })
            .from(redirect)
            .where(eq(redirect.fromPath, `/products/${productSlug}`));
          expect(rows).toStrictEqual([]);
        });
      } finally {
        await fixture.cleanup();
      }
    },
  );

  it(
    'given a LIVE (not sold) Product, then the same path is allowed — the refusal is about SOLD, not about PDPs',
    { timeout: LONG },
    async () => {
      const fixture = await makeProductFixture();
      const productSlug = `indigo-fields-no-7-${fixture.suffix}`;
      try {
        const ns = `t15d-${newId().slice(0, 8)}`;
        await inRollbackTx(async (tx) => {
          const result = await createRedirect(tx, {
            fromPath: `/products/${productSlug}`,
            toPath: `/${ns}/successor`,
            reason: 'Superseded by a newer piece.',
          });
          expect(result.toPath).toBe(`/${ns}/successor`);
        });
      } finally {
        await fixture.cleanup();
      }
    },
  );

  it(
    'given a protocol-relative target, then Zod refuses it before the plan',
    { timeout: LONG },
    async () => {
      const ns = `t15d-${newId().slice(0, 8)}`;
      await inRollbackTx(async (tx) => {
        const before = await liveCount(tx, ns);
        await expect(
          createRedirect(tx, {
            fromPath: `/${ns}/a`,
            toPath: '//evil.example/phish',
            reason: 'An open redirect, refused.',
          }),
        ).rejects.toBeInstanceOf(RedirectInputInvalidError);
        expect(await liveCount(tx, ns)).toBe(before);
      });
    },
  );

  it(
    'given a fromPath that already has a live row, then REDIRECT_EXISTS',
    { timeout: LONG },
    async () => {
      const ns = `t15d-${newId().slice(0, 8)}`;
      await inRollbackTx(async (tx) => {
        await createRedirect(tx, { fromPath: `/${ns}/a`, toPath: `/${ns}/b`, reason: 'First.' });
        await expect(
          createRedirect(tx, { fromPath: `/${ns}/a`, toPath: `/${ns}/c`, reason: 'Second.' }),
        ).rejects.toBeInstanceOf(RedirectExistsError);
      });
    },
  );
});

describe('_context §6 rule 8 — exactly one AuditLog row, in the same transaction', () => {
  it(
    'given an accepted write, then exactly ONE audit row names the Redirect',
    { timeout: LONG },
    async () => {
      const ns = `t15d-${newId().slice(0, 8)}`;
      await inRollbackTx(async (tx) => {
        const first = await createRedirect(tx, {
          fromPath: `/${ns}/a`,
          toPath: `/${ns}/b`,
          reason: 'I renamed this piece.',
        });
        const second = await createRedirect(tx, {
          fromPath: `/${ns}/b`,
          toPath: `/${ns}/c`,
          reason: 'And renamed it again.',
        });

        const rows = await auditRowsFor(tx, [first.id, second.id]);
        expect(rows).toHaveLength(2);
        for (const row of rows) {
          expect(row.entityType).toBe('Redirect');
          expect(row.action).toBe('redirect.create');
          expect(row.reason).not.toBeNull();
        }
        // The collapse is part of the record: "which of my old addresses moved when I renamed
        // this piece?" is answerable from the ledger alone.
        const secondRow = rows.find((row) => row.entityId === second.id);
        expect(JSON.stringify(secondRow?.afterJson)).toContain(`/${ns}/a`);
      });
    },
  );

  it(
    'given the audit write FAILS, then the Redirect row is absent — the mutation fails with it',
    { timeout: LONG },
    async () => {
      const ns = `t15d-${newId().slice(0, 8)}`;
      // The transaction is the point, so this one is NOT wrapped in inRollbackTx: the write is
      // attempted for real and must roll itself back. The namespace is unique, so a leak would
      // be visible as a surviving row.
      await expect(
        dbUnpooled.transaction(async (tx) => {
          await createRedirect(
            tx,
            { fromPath: `/${ns}/a`, toPath: `/${ns}/b`, reason: 'Audit will fail.' },
            {
              now: () => new Date(),
              writeAudit: () => Promise.reject(new Error('audit unavailable (deliberate)')),
            },
          );
        }),
      ).rejects.toThrow(/audit unavailable/);

      const survivors = await dbUnpooled
        .select({ fromPath: redirect.fromPath })
        .from(redirect)
        .where(like(redirect.fromPath, `/${ns}/%`));
      expect(survivors).toStrictEqual([]);
    },
  );
});

describe('DM-04 — a soft-deleted Redirect is not a redirect', () => {
  it(
    'given a soft-deleted row, then it does not collapse into a new write and it is not read back',
    { timeout: LONG },
    async () => {
      const ns = `t15d-${newId().slice(0, 8)}`;
      await inRollbackTx(async (tx) => {
        const revoked = await createRedirect(tx, {
          fromPath: `/${ns}/a`,
          toPath: `/${ns}/b`,
          reason: 'Written, then thought better of.',
        });
        await tx
          .update(redirect)
          .set({ deletedAt: new Date(), deleteReason: 'Owner revoked it.' })
          .where(eq(redirect.id, revoked.id));

        // b -> c must NOT drag the revoked a -> b along with it.
        const result = await createRedirect(tx, {
          fromPath: `/${ns}/b`,
          toPath: `/${ns}/c`,
          reason: 'A genuine move.',
        });
        expect(result.rewritten).toStrictEqual([]);
        expect(await livePairs(tx, ns)).toStrictEqual({ [`/${ns}/b`]: `/${ns}/c` });
      });
    },
  );
});
