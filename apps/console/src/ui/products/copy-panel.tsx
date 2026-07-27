'use client';

import { MIN_PUBLISH_WORDS, storyWordCount } from '@repo/core';

import { ConsoleForm, type ConsoleFormField } from '../console-form/console-form';

import { COPY_FORM_ID } from './gate-focus';
import {
  readEntityField,
  submitProductUpdate,
  type ProductTextEntity,
} from './product-update-transport';

/**
 * CopyPanel (phase 35f §2.3) — the story and the description.
 *
 * Both save through the shared `<ConsoleForm>` → `product.update`. A LIVE word count is shown under
 * each field as HELP, never a blocker: the publish gate is the enforcer, and it blocks. The floor is
 * imported from `core` (`MIN_PUBLISH_WORDS`), never re-planted as a literal here — the rule lives in
 * `core/catalog/publish-gate.ts` and nowhere else (criterion 3). The word counter is `storyWordCount`,
 * the SAME function the gate counts with, so the help and the gate can never disagree.
 *
 * The form id is `COPY_FORM_ID`, so the story textarea is `${COPY_FORM_ID}-storyHtml` — the exact id
 * the checklist's "Fix this" focuses for a too-short story (`gate-focus.ts`).
 */

function wordCountHint(value: string): string {
  const count = storyWordCount(value);
  const words = count === 1 ? '1 word' : `${String(count)} words`;
  return count >= MIN_PUBLISH_WORDS
    ? `${words} — long enough to publish.`
    : `${words} so far — aim for at least ${String(MIN_PUBLISH_WORDS)}.`;
}

export function CopyPanel({
  productId,
  version,
  storyHtml,
  descriptionHtml,
  locked,
  lockedReason,
}: {
  readonly productId: string;
  readonly version: number;
  readonly storyHtml: string | null;
  readonly descriptionHtml: string | null;
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const fields: readonly ConsoleFormField[] = [
    {
      name: 'descriptionHtml',
      label: 'Description',
      kind: 'textarea',
      initialValue: descriptionHtml ?? '',
      liveHint: wordCountHint,
    },
    {
      name: 'storyHtml',
      label: 'The maker story',
      kind: 'textarea',
      initialValue: storyHtml ?? '',
      liveHint: wordCountHint,
    },
  ];

  return (
    <section className="editor-panel" aria-labelledby="panel-copy-title">
      <h2 id="panel-copy-title" className="editor-panel__title">
        The words
      </h2>
      <ConsoleForm<ProductTextEntity>
        formId={COPY_FORM_ID}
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
