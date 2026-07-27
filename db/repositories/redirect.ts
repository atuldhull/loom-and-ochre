import { isSafeRedirectPath, newId, planRedirect, type RedirectRow } from '@repo/core';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '../client';
import type { Tx } from '../human-codes';
import { auditLog } from '../schema/audit-log';
import { product } from '../schema/catalogue';
import { redirect } from '../schema/media';

/**
 * db/repositories/redirect — THE ONE WRITE PATH for a `Redirect` row (phase 15d §2.2), plus the
 * two reads the proxy needs to answer a request for an old address.
 *
 * THIS FILE HAS NO HTTP SURFACE, AND THAT IS DELIBERATE (phase 15d §1.3). There is no
 * `'use server'` directive here and no server action anywhere in this phase. The only
 * `mutation()` wrapper in the repo is phase 14C's, whose capability type is the literal
 * `'public'`; a `redirect.create` action written against it today would be an UNAUTHENTICATED
 * endpoint that lets a stranger 301 the storefront to a site of their choosing. So
 * `createRedirect` is a plain server-side function, called from a script or a test until the
 * capability matrix exists.
 *
 * FR-ADMIN-024: wrapped as mutation({ capability: 'redirect.create' }) by phase 32; the Console
 * UI is phase 40.
 *
 * A raw `INSERT INTO "Redirect"` outside a migration or a test fixture fails review (§4
 * constraint 1): the chain collapse, the loop refusal, the sold-Piece refusal and the audit row
 * only exist here.
 */

/** The named refusals (§4 constraint 9). Never a bare throw, never a 500. */
export class RedirectLoopError extends Error {
  readonly code = 'REDIRECT_LOOP';
  constructor(fromPath: string, toPath: string) {
    super(`REDIRECT_LOOP: ${fromPath} -> ${toPath} would close a redirect cycle`);
    this.name = 'RedirectLoopError';
  }
}

export class RedirectSelfError extends Error {
  readonly code = 'REDIRECT_SELF';
  constructor(fromPath: string) {
    super(`REDIRECT_SELF: ${fromPath} cannot redirect to itself`);
    this.name = 'RedirectSelfError';
  }
}

/**
 * RD-5, in code, because the future contractor who does this will be helpful, confident and
 * wrong: a `SOLD_ARCHIVED` PDP stays 200, indexed, self-canonical and in
 * `sitemap-products.xml`. It is the provenance record of a real object somebody owns.
 */
export class RedirectSoldPieceError extends Error {
  readonly code = 'REDIRECT_SOLD_PIECE';
  constructor(fromPath: string) {
    super(`REDIRECT_SOLD_PIECE: ${fromPath} is a sold piece's PDP and is never redirected`);
    this.name = 'RedirectSoldPieceError';
  }
}

/** The payload failed Zod. It never reached the plan, and nothing was written. */
export class RedirectInputInvalidError extends Error {
  readonly code = 'REDIRECT_INPUT_INVALID';
  readonly issues: string;
  constructor(issues: string) {
    super(`REDIRECT_INPUT_INVALID: ${issues}`);
    this.name = 'RedirectInputInvalidError';
    this.issues = issues;
  }
}

/** `fromPath` already has a live row. Re-pointing it is phase 40's screen, not a silent write. */
export class RedirectExistsError extends Error {
  readonly code = 'REDIRECT_EXISTS';
  constructor(fromPath: string) {
    super(`REDIRECT_EXISTS: a live Redirect already answers ${fromPath}`);
    this.name = 'RedirectExistsError';
  }
}

/**
 * A site-relative path, and only that. `//evil.example` is protocol-relative and resolves to
 * another origin — the classic open redirect — so the shape is checked here at the trust
 * boundary (canon §6 rule 12) and again on the read path, which must survive a row that never
 * met this schema.
 */
const PathSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine(isSafeRedirectPath, 'must be a site-relative path beginning with a single "/"');

export const CreateRedirectSchema = z.object({
  fromPath: PathSchema,
  toPath: PathSchema,
  /** RD-1: a permanent move is a 301. 308 is allowed for the same reason Next emits one. */
  statusCode: z.union([z.literal(301), z.literal(308)]).default(301),
  /** Aarti's own words, in the ledger, for the maintainer reading it at 11pm. */
  reason: z.string().min(1).max(500),
});

export type CreateRedirectInput = z.input<typeof CreateRedirectSchema>;

export type CreateRedirectResult = {
  readonly id: string;
  readonly fromPath: string;
  readonly toPath: string;
  readonly statusCode: number;
  /** The `a -> b` rows RD-2 re-pointed at the new terminus, as they now read. */
  readonly rewritten: readonly RedirectRow[];
};

/**
 * Injected so a test can force the audit write to fail and prove the `Redirect` row goes with
 * it (§5 AC 5). Production writes one `AuditLog` row through the caller's transaction.
 */
export type CreateRedirectDeps = {
  readonly writeAudit: (tx: Tx, row: RedirectAuditRow) => Promise<void>;
  readonly now: () => Date;
};

export type RedirectAuditRow = {
  readonly at: Date;
  readonly entityId: string;
  readonly beforeJson: unknown;
  readonly afterJson: unknown;
  readonly reason: string;
};

export const defaultCreateRedirectDeps: CreateRedirectDeps = {
  now: () => new Date(),
  writeAudit: async (tx, row) => {
    await tx.insert(auditLog).values({
      at: row.at,
      // There is no admin session, no actor and no step-up until phases 30–32, and inventing
      // one would be a lie in an append-only ledger. `SYSTEM` is what actually did this: a
      // script or a job, run by the studio. Phase 32 passes the real actor through.
      actorType: 'SYSTEM',
      actorId: null,
      mode: 'SYSTEM',
      entityType: 'Redirect',
      entityId: row.entityId,
      action: 'redirect.create',
      beforeJson: row.beforeJson ?? null,
      afterJson: row.afterJson ?? null,
      reason: row.reason,
      ip: null,
      userAgent: null,
    });
  },
};

const PDP_PATH = /^\/products\/([^/?#]+)$/;

/**
 * Write ONE `Redirect`, with its RD-2 chain rewrites and exactly ONE `AuditLog` row, inside the
 * caller's transaction. If the audit write fails, the whole mutation fails (canon §6 rule 8) —
 * the rows are in the same transaction and nothing is committed until both succeed.
 *
 * The order is not negotiable: validate -> refuse a sold Piece -> plan -> write. Every refusal
 * happens BEFORE any write, so a refused call leaves the row count unchanged.
 */
export async function createRedirect(
  tx: Tx,
  input: CreateRedirectInput,
  deps: CreateRedirectDeps = defaultCreateRedirectDeps,
): Promise<CreateRedirectResult> {
  // 1. VALIDATE. Zod at the trust boundary (canon §6 rule 12).
  const parsed = CreateRedirectSchema.safeParse(input);
  if (!parsed.success) {
    throw new RedirectInputInvalidError(
      parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; '),
    );
  }
  const next = parsed.data;

  // 2. RD-5. A sold Piece is never redirected — refused before anything is read for the plan.
  const soldSlug = PDP_PATH.exec(next.fromPath)?.[1];
  if (soldSlug !== undefined) {
    const rows = await tx
      .select({ availabilityType: product.availabilityType })
      .from(product)
      .where(and(eq(product.slug, soldSlug), isNull(product.deletedAt))) // DM-04
      .limit(1);
    if (rows[0]?.availabilityType === 'SOLD_ARCHIVED') {
      throw new RedirectSoldPieceError(next.fromPath);
    }
  }

  // 3. PLAN. Every LIVE row, because a soft-deleted one is not a redirect and must not collapse
  //    into anything (DM-04).
  const existingRows = await tx
    .select({ fromPath: redirect.fromPath, toPath: redirect.toPath })
    .from(redirect)
    .where(isNull(redirect.deletedAt));

  if (existingRows.some((row) => row.fromPath === next.fromPath)) {
    throw new RedirectExistsError(next.fromPath);
  }

  const plan = planRedirect(existingRows, next);
  if (plan.kind === 'REFUSED') {
    if (plan.code === 'REDIRECT_SELF') throw new RedirectSelfError(next.fromPath);
    throw new RedirectLoopError(next.fromPath, next.toPath);
  }

  // 4. WRITE — the row, the RD-2 rewrites and the ONE audit row, all in this transaction.
  const now = deps.now();
  const id = newId();
  await tx.insert(redirect).values({
    id,
    fromPath: plan.insert.fromPath,
    toPath: plan.insert.toPath,
    statusCode: next.statusCode,
    reason: next.reason,
  });

  for (const rewritten of plan.rewrite) {
    // `updatedAt` is trigger-maintained (DM-06, set_updated_at()) — setting it here would be a
    // second, disagreeing clock.
    await tx
      .update(redirect)
      .set({ toPath: rewritten.toPath })
      .where(and(eq(redirect.fromPath, rewritten.fromPath), isNull(redirect.deletedAt)));
  }

  await deps.writeAudit(tx, {
    at: now,
    entityId: id,
    // SEO-18: the collapse is part of the record. "Which of my old addresses moved when I
    // renamed this piece?" is answerable from the ledger alone, without a diff of the table.
    beforeJson: { chainRewrittenFrom: plan.rewrite.map((row) => row.fromPath) },
    afterJson: {
      fromPath: plan.insert.fromPath,
      toPath: plan.insert.toPath,
      statusCode: next.statusCode,
      chainRewritten: plan.rewrite,
    },
    reason: next.reason,
  });

  return {
    id,
    fromPath: plan.insert.fromPath,
    toPath: plan.insert.toPath,
    statusCode: next.statusCode,
    rewritten: plan.rewrite,
  };
}

/**
 * The read side of `/products/{slug}`, for the proxy (§2.3 items 4 and 5): does this slug name a
 * Product, is it soft-deleted, and is it a sold Piece?
 *
 * One query, one round trip. `null` means no Product has ever carried this slug — which is a
 * plain 404 and never a 410 (SEO-24: a 410 asserts "this existed and is gone for good"; saying
 * that about a slug nobody ever used is a lie, and it is also an enumeration oracle).
 *
 * NOTE the deliberate absence of a `deletedAt IS NULL` filter: this is the ONE read in the repo
 * that must SEE a soft-deleted row, because RD-6's 410 is precisely the answer for one. Nothing
 * about the Product is returned — only the two booleans the proxy decides on.
 */
export type PdpRouteState = {
  readonly softDeleted: boolean;
  readonly soldArchived: boolean;
};

export function createRedirectReadRepository(database: typeof db = db) {
  return {
    async getPdpRouteState(slug: string): Promise<PdpRouteState | null> {
      const rows = await database
        .select({ deletedAt: product.deletedAt, availabilityType: product.availabilityType })
        .from(product)
        .where(eq(product.slug, slug))
        .limit(1);
      const row = rows[0];
      if (row === undefined) return null;
      return {
        softDeleted: row.deletedAt !== null,
        soldArchived: row.availabilityType === 'SOLD_ARCHIVED',
      };
    },
  };
}

export const redirectReadRepository = createRedirectReadRepository();
