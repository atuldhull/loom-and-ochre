'use client';

import type { ActionResult } from '@repo/core/actions';

import { ConsoleForm, type ConsoleFormField } from '../../../../ui/console-form/console-form';

/**
 * The dev-only harness's client half (phase 34d §2.5): it wires `ConsoleForm`'s `submit` to a
 * `fetch` at `/api/_dev/console-form`, which drives the EXISTING `product.update` action. The form
 * component knows nothing about the transport — phase 35's price editor will wire its own.
 *
 * `materialsDeclaration` is declared **guarded** so the no-cache / no-restore branch (SM-07,
 * ADM-008) is exercised by the harness too — it is not price, but the harness only needs one
 * guarded field to prove the branch.
 */

/** The Product text entity `product.update` returns — enough to re-baseline the form after a save. */
type ProductEntity = {
  readonly version: number;
  readonly title: string;
  readonly subtitle: string | null;
  readonly descriptionHtml: string | null;
  readonly storyHtml: string | null;
  readonly materialsDeclaration: string;
};

const HARNESS_PATH = '/api/_dev/console-form';

export function HarnessForm({
  productId,
  version,
  title,
  subtitle,
  descriptionHtml,
  storyHtml,
  materialsDeclaration,
  locked,
  lockedReason,
}: {
  readonly productId: string;
  readonly version: number;
  readonly title: string;
  readonly subtitle: string;
  readonly descriptionHtml: string;
  readonly storyHtml: string;
  readonly materialsDeclaration: string;
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const fields: readonly ConsoleFormField[] = [
    { name: 'title', label: 'Title', kind: 'text', initialValue: title },
    { name: 'subtitle', label: 'Subtitle', kind: 'text', initialValue: subtitle },
    { name: 'descriptionHtml', label: 'Description', kind: 'textarea', initialValue: descriptionHtml },
    { name: 'storyHtml', label: 'Story', kind: 'textarea', initialValue: storyHtml },
    {
      name: 'materialsDeclaration',
      label: 'Materials',
      kind: 'textarea',
      initialValue: materialsDeclaration,
      guarded: true,
      hint: 'This is a guarded field in the harness — it is never brought back for you.',
    },
  ];

  async function submit(payload: Record<string, unknown>): Promise<ActionResult<ProductEntity>> {
    const response = await fetch(HARNESS_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (response.status === 404) {
      return { ok: false, code: 'NOT_PERMITTED', message: "You can't do that." };
    }
    return (await response.json()) as ActionResult<ProductEntity>;
  }

  return (
    <ConsoleForm<ProductEntity>
      formId="dev-product-text"
      fields={fields}
      expectedVersion={version}
      extraPayload={{ productId }}
      locked={locked}
      lockedReason={lockedReason}
      submit={submit}
      readEntityField={(entity, name) => {
        const raw = (entity as unknown as Record<string, unknown>)[name];
        return typeof raw === 'string' ? raw : '';
      }}
    />
  );
}
