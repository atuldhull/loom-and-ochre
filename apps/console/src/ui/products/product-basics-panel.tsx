'use client';

import { useId } from 'react';
import type { ProductStatus } from '@repo/core';

import { ConsoleForm, type ConsoleFormField } from '../console-form/console-form';

import {
  readEntityField,
  submitProductUpdate,
  type ProductTextEntity,
} from './product-update-transport';

/**
 * ProductBasicsPanel (phase 35f §2.3) — title, subtitle and the slug.
 *
 * Title and subtitle save through the shared `<ConsoleForm>` → `product.update` (explicit Save,
 * `expectedVersion` + `idempotencyKey` on every call, the 34d conflict dialog on `STALE_VERSION`).
 *
 * **The slug is shown read-only.** `product.update` carries NO slug field (35c) and a published
 * address changes only through the guarded `product.updateSlug`, whose UI is 35g's — so there is no
 * write path for the slug in this sub-phase, on a DRAFT or otherwise. Rather than draw a field that
 * cannot save (a dead input is worse than an honest read-only one), it is displayed disabled with a
 * line saying so. Flagged for the Lead PM: the phase file expects a DRAFT slug to be editable via
 * `product.update`, but that action has no slug field.
 */

export function ProductBasicsPanel({
  productId,
  version,
  title,
  subtitle,
  slug,
  status,
  locked,
  lockedReason,
}: {
  readonly productId: string;
  readonly version: number;
  readonly title: string;
  readonly subtitle: string | null;
  readonly slug: string;
  readonly status: ProductStatus;
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const slugId = useId();

  const fields: readonly ConsoleFormField[] = [
    { name: 'title', label: 'Title', kind: 'text', initialValue: title },
    {
      name: 'subtitle',
      label: 'Subtitle',
      kind: 'text',
      initialValue: subtitle ?? '',
      hint: 'A short line under the title. Optional.',
    },
  ];

  const slugNote =
    status === 'DRAFT'
      ? 'This web address is set automatically while the piece is a draft. Changing it deliberately arrives with the rest of the panels.'
      : 'This piece is live, so its web address can only be changed deliberately — that guarded step is still being built.';

  return (
    <section className="editor-panel" aria-labelledby="panel-basics-title">
      <h2 id="panel-basics-title" className="editor-panel__title">
        The basics
      </h2>

      <div className="editor-panel__field editor-panel__field--readonly">
        <label className="console-form__label" htmlFor={slugId}>
          Web address
        </label>
        <input
          id={slugId}
          className="console-form__input"
          type="text"
          value={`/products/${slug}`}
          readOnly
          disabled
        />
        <p className="console-form__hint">{slugNote}</p>
      </div>

      <ConsoleForm<ProductTextEntity>
        formId="product-basics"
        fields={fields}
        expectedVersion={version}
        extraPayload={{ productId }}
        locked={locked}
        lockedReason={lockedReason}
        submit={submitProductUpdate}
        readEntityField={readEntityField}
      />
    </section>
  );
}
