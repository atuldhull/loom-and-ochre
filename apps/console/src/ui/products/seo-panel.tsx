'use client';

import type { ProductStatus } from '@repo/core';
import { useCallback, useState } from 'react';

import { ConsoleForm, type ConsoleFormField } from '../console-form/console-form';

import { SEO_PANEL_ID } from './gate-focus';
import { SLUG_PATH, postProductAction } from './product-controls-transport';
import {
  readEntityField,
  submitProductUpdate,
  type ProductTextEntity,
} from './product-update-transport';
import { useStepUp } from './use-step-up';

/**
 * SeoPanel (phase 35g §2.5) — the meta title / description, and the guarded slug change.
 *
 * Meta title and description save through the shared `<ConsoleForm>` → `product.update` (explicit
 * Save, `expectedVersion` + `idempotencyKey`, the 34d conflict dialog).
 *
 * **The slug is read-only.** On a DRAFT it is auto-derived (35f left it so; `product.update` carries
 * no slug field — flagged, unchanged this phase). On a PUBLISHED piece it changes ONLY through the
 * guarded `product.updateSlug` (35d): a typed confirmation, a fresh `SETTINGS` passkey step-up and a
 * reason. This reuses the kernel's guarded flow and phase 33's confirm pattern — it does not build a
 * second confirm dialog. `SLUG_TAKEN` (with its suggestion) and `REDIRECT_LOOP` render as the
 * server's own human sentences.
 */

type SlugEntity = { readonly slug: string; readonly version: number };

export function SeoPanel({
  productId,
  version,
  slug,
  status,
  seoTitle,
  seoDescription,
  locked,
  lockedReason,
}: {
  readonly productId: string;
  readonly version: number;
  readonly slug: string;
  readonly status: ProductStatus;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const stepUp = useStepUp();
  const [changing, setChanging] = useState(false);
  const [newSlug, setNewSlug] = useState('');
  const [confirmSlug, setConfirmSlug] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const fields: readonly ConsoleFormField[] = [
    { name: 'seoTitle', label: 'Search-result title', kind: 'text', initialValue: seoTitle ?? '' },
    {
      name: 'seoDescription',
      label: 'Search-result description',
      kind: 'textarea',
      initialValue: seoDescription ?? '',
    },
  ];

  const published = status !== 'DRAFT';

  const changeSlug = useCallback(async (): Promise<void> => {
    setMessage(null);
    if (locked) {
      setMessage(lockedReason);
      return;
    }
    if (newSlug.trim() === '') {
      setMessage('Type the new web address.');
      return;
    }
    if (newSlug.trim() !== confirmSlug.trim()) {
      setMessage('The two addresses do not match — type the new address again to confirm.');
      return;
    }
    if (reason.trim().length < 3) {
      setMessage('Tell me why, in a few words, before you change the address.');
      return;
    }

    setBusy(true);
    const stepped = await stepUp('SETTINGS');
    if (!stepped.ok) {
      setBusy(false);
      setMessage(
        stepped.reason === 'CANCELLED'
          ? 'You cancelled. Nothing was changed.'
          : 'That passkey step did not work. Try again.',
      );
      return;
    }

    const result = await postProductAction<SlugEntity>(SLUG_PATH, {
      productId,
      expectedVersion: version,
      idempotencyKey: crypto.randomUUID(),
      reason: reason.trim(),
      slug: newSlug.trim(),
    }).catch(() => null);
    setBusy(false);

    if (result === null) {
      setMessage("That didn't go through. Try again.");
      return;
    }
    if (result.ok) {
      window.location.reload();
      return;
    }
    // SLUG_TAKEN (with suggestion), REDIRECT_LOOP, REDIRECT_SOLD_PIECE, STALE_VERSION — all already
    // human sentences from the action; STEP_UP_REQUIRED means the step-up was too old, so prompt again.
    setMessage('message' in result ? result.message : 'That address could not be used. Try another one.');
  }, [confirmSlug, locked, lockedReason, newSlug, productId, reason, stepUp, version]);

  return (
    <section id={SEO_PANEL_ID} className="editor-panel" tabIndex={-1} aria-labelledby="panel-seo-title">
      <h2 id="panel-seo-title" className="editor-panel__title">
        How it appears in search
      </h2>

      <div className="editor-panel__field editor-panel__field--readonly">
        <label className="console-form__label" htmlFor="seo-current-slug">Web address</label>
        <input
          id="seo-current-slug"
          className="console-form__input"
          type="text"
          value={`/products/${slug}`}
          readOnly
          disabled
        />
        {published ? (
          <p className="console-form__hint">
            This piece is live, so its address changes only deliberately. Anyone who saved the old
            address will be sent to the new one. Old links keep working.
          </p>
        ) : (
          <p className="console-form__hint">
            This address is set automatically while the piece is a draft.
          </p>
        )}
      </div>

      {published && !changing && (
        <button
          type="button"
          className="editor-panel__button"
          disabled={locked}
          onClick={() => {
            setChanging(true);
            setNewSlug('');
            setConfirmSlug('');
            setReason('');
            setMessage(null);
          }}
        >
          Change the address
        </button>
      )}

      {published && changing && (
        <div className="seo-panel__slug-change">
          <div className="editor-panel__field">
            <label className="console-form__label" htmlFor="seo-new-slug">New web address</label>
            <input id="seo-new-slug" className="console-form__input" type="text" value={newSlug}
              onChange={(e) => { setNewSlug(e.target.value); }} />
            <p className="console-form__hint">Lowercase words joined by single hyphens, like indigo-fields.</p>
          </div>
          <div className="editor-panel__field">
            <label className="console-form__label" htmlFor="seo-confirm-slug">Type the new address again to confirm</label>
            <input id="seo-confirm-slug" className="console-form__input" type="text" value={confirmSlug}
              onChange={(e) => { setConfirmSlug(e.target.value); }} />
          </div>
          <div className="editor-panel__field">
            <label className="console-form__label" htmlFor="seo-reason">Why are you changing the address?</label>
            <textarea id="seo-reason" className="console-form__textarea" value={reason}
              onChange={(e) => { setReason(e.target.value); }} />
          </div>
          <div className="editor-panel__actions">
            <button type="button" className="editor-panel__button editor-panel__button--primary"
              disabled={busy} onClick={() => void changeSlug()}>
              Change it with your passkey
            </button>
            <button type="button" className="editor-panel__button editor-panel__button--quiet"
              disabled={busy} onClick={() => { setChanging(false); setMessage(null); }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {message !== null && <p className="console-form__status" role="status">{message}</p>}

      <ConsoleForm<ProductTextEntity>
        formId="product-seo"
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
