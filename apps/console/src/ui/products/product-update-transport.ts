import type { ActionResult } from '@repo/core/actions';

/**
 * The product editor's ONE transport (phase 35f §2.3). Both panels POST their `product.update`
 * envelope here; the form component never imports a server action directly (34d's contract — the
 * consumer wires the transport). Same-origin `fetch` so the browser sets `Origin` (the gate's CSRF
 * check) and the `__Host-` session cookie rides along.
 *
 * The route returns the action's `{ ok, entity, auditId }` / `STALE_VERSION` envelope verbatim, so
 * this hands `ActionResult` straight back to `<ConsoleForm>`. A 404 is the opaque denial (SEC-236),
 * surfaced as the same `NOT_PERMITTED` the action itself would return.
 */

/** The Product text entity `product.update` returns — enough to re-baseline the form after a save. */
export type ProductTextEntity = {
  readonly version: number;
  readonly title: string;
  readonly subtitle: string | null;
  readonly descriptionHtml: string | null;
  readonly storyHtml: string | null;
  readonly materialsDeclaration: string;
};

const UPDATE_PATH = '/api/admin/product/update';

export async function submitProductUpdate(
  payload: Record<string, unknown>,
): Promise<ActionResult<ProductTextEntity>> {
  const response = await fetch(UPDATE_PATH, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (response.status === 404) {
    return { ok: false, code: 'NOT_PERMITTED', message: "You can't do that." };
  }
  return (await response.json()) as ActionResult<ProductTextEntity>;
}

/** Re-baseline a form field off a success entity (strings only; anything else answers `undefined`). */
export function readEntityField(entity: ProductTextEntity, name: string): string | undefined {
  const raw = (entity as unknown as Record<string, unknown>)[name];
  return typeof raw === 'string' ? raw : raw === null ? '' : undefined;
}
