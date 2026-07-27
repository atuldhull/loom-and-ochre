import 'server-only';

import {
  evaluatePublishGate,
  type AvailabilityType,
  type GateFailure,
  type ProductStatus,
} from '@repo/core';
import { loadPublishGateInput } from '@repo/db/repositories/publish-gate';
import { findProductText } from '@repo/db/repositories/product-write';

import { consoleDatabase } from './database';

/**
 * The product editor's read side (phase 35f §2.3).
 *
 * The SERVER loads the Product and everything the gate needs, runs `evaluatePublishGate` ON THE
 * SERVER, and hands the resulting `GateFailure[]` to the page. There is ONE gate, it lives in
 * `core/catalog/publish-gate.ts`, and the client only renders its output — it never re-derives a
 * rule (the third trap). The gate input is assembled by the SAME `loadPublishGateInput` repository
 * `product.publish` uses, so the checklist Aarti reads and the refusal the publish action would
 * raise are computed from one function against the same freshly-loaded state.
 *
 * A read: no transaction opened for a mutation, no `AuditLog` row. `consoleDatabase.db` satisfies the
 * repository's `Tx` (both only call `.execute`), exactly as the 34d harness reads through it.
 */

export type ProductEditorData = {
  readonly id: string;
  readonly version: number;
  readonly status: ProductStatus;
  readonly slug: string;
  readonly availabilityType: AvailabilityType;
  /** Whether the leaf Category sits under the reserved `toys` L1 — the ToySafetyPanel renders iff so. */
  readonly isToysLeaf: boolean;
  readonly title: string;
  readonly subtitle: string | null;
  readonly descriptionHtml: string | null;
  readonly storyHtml: string | null;
  /** EVERY unmet publish condition, in the gate's own words (ADM-003); `[]` ⇒ ready to publish. */
  readonly failures: readonly GateFailure[];
};

/** Load the editor's data, or `null` when the Product does not exist or is soft-deleted (DM-04). */
export async function loadProductEditor(productId: string): Promise<ProductEditorData | null> {
  const facts = await loadPublishGateInput(consoleDatabase.db, productId);
  if (facts === null) return null;

  const text = await findProductText(consoleDatabase.db, productId);
  if (text === null) return null;

  return {
    id: text.id,
    version: text.version,
    status: facts.status as ProductStatus,
    slug: facts.slug,
    availabilityType: facts.gateInput.availabilityType,
    isToysLeaf: facts.gateInput.isToysLeaf,
    title: text.title,
    subtitle: text.subtitle,
    descriptionHtml: text.descriptionHtml,
    storyHtml: text.storyHtml,
    failures: evaluatePublishGate(facts.gateInput),
  };
}
