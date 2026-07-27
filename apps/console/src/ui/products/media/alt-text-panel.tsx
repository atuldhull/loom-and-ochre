'use client';

import { MEDIA_ROLE_ORDER, validateAltText, type MediaRole } from '@repo/core';
import { useState } from 'react';

import { ALT_TEXT_PANEL_ID } from '../gate-focus';

import { roleLabel } from './media-roles-copy';
import type { QueueItemView } from './use-media-queue';

/**
 * AltTextPanel (phase 35h §2.4) — the thing that makes the shop usable by a blind customer, and the
 * ONLY way a staged upload becomes a `Media` row. For every uploaded-but-unattached photograph it
 * shows a role picker and an alt-text field with the ADM-047 helper, marks a missing description
 * "Needs alt text" in `color.status.warning` THE MOMENT it lands (she must not press Publish to
 * discover it), and calls `media.upload` — which validates the alt text IN THE ACTION.
 *
 * The client hint is HELP, not enforcement: it imports the SAME `core/media/alt-text.ts`
 * `validateAltText` (no second rule set) purely to warn early. The action stays the enforcer with
 * the client hostile; a rejection is rendered per photograph, in Aarti's voice, named BY POSITION.
 */

const ADM_047_HELPER =
  'Describe what is in the photograph, as if to someone on the phone: “A charcoal wool shawl folded on a wooden bench, its fringe catching low sun.”';

/** The result the studio hands back from `media.upload` (an attach). */
export type AttachResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

type CardState = {
  readonly role: MediaRole | '';
  readonly altText: string;
  readonly busy: boolean;
  readonly error: string | null;
};

const EMPTY_CARD: CardState = { role: '', altText: '', busy: false, error: null };

/** The plain-voice, client-side hint for a rejection — mirrors the action's copy, never enforces. */
function hintFor(altText: string, photoNumber: number, context: {
  readonly productTitle: string;
  readonly originalFilename: string | null;
  readonly cloudinaryPublicId: string | null;
}): string | null {
  if (altText.trim() === '') return null; // the "Needs alt text" badge covers empty
  const rejection = validateAltText(altText, context);
  if (rejection === null) return null;
  switch (rejection) {
    case 'EMPTY':
      return `Photo ${String(photoNumber)} still needs a description.`;
    case 'TOO_SHORT':
      return `Photo ${String(photoNumber)}'s description is too short — say what is actually in the picture.`;
    case 'EQUALS_TITLE':
      return `Photo ${String(photoNumber)}'s description just repeats the title. A screen reader already reads the title — say what this photo shows.`;
    case 'EQUALS_FILENAME':
      return `Photo ${String(photoNumber)}'s description looks like the file name. Describe what is in the picture.`;
    case 'PLACEHOLDER_WORD':
    case 'PLACEHOLDER_PREFIX':
      return `Photo ${String(photoNumber)}'s description is a placeholder. Say what the photo actually shows.`;
  }
}

export function AltTextPanel({
  waiting,
  productTitle,
  onAttach,
  locked,
  lockedReason,
}: {
  /** The UPLOADED-but-unattached uploads, in queue order — each becomes a Media row here. */
  readonly waiting: readonly QueueItemView[];
  readonly productTitle: string;
  readonly onAttach: (uploadId: string, role: MediaRole, altText: string) => Promise<AttachResult>;
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const [cards, setCards] = useState<Record<string, CardState>>({});

  const cardFor = (key: string): CardState => cards[key] ?? EMPTY_CARD;
  const patch = (key: string, next: Partial<CardState>): void => {
    setCards((prev) => ({ ...prev, [key]: { ...(prev[key] ?? EMPTY_CARD), ...next } }));
  };

  const attach = async (item: QueueItemView, photoNumber: number): Promise<void> => {
    const key = item.uploadId ?? item.clientQueueId;
    const card = cardFor(key);
    if (card.role === '') {
      patch(key, { error: `Choose what photo ${String(photoNumber)} shows before you add it.` });
      return;
    }
    if (item.uploadId === null) return;
    patch(key, { busy: true, error: null });
    const result = await onAttach(item.uploadId, card.role, card.altText.trim());
    if (!result.ok) {
      patch(key, { busy: false, error: result.message });
      return;
    }
    // On success the studio reloads the server truth; keep the card busy through the reload.
  };

  return (
    <section
      id={ALT_TEXT_PANEL_ID}
      className="editor-panel"
      tabIndex={-1}
      aria-labelledby="panel-alt-title"
    >
      <h2 id="panel-alt-title" className="editor-panel__title">
        Describe each photograph
      </h2>
      <p className="editor-panel__note">
        Every photograph needs a short description of what it shows before it goes on the piece — a
        shopper using a screen reader depends on it. {ADM_047_HELPER}
      </p>

      {waiting.length === 0 ? (
        <p className="editor-panel__note">
          No photographs are waiting for a description. As each one finishes uploading, it appears
          here for you to describe.
        </p>
      ) : (
        <ol className="alt-panel__list">
          {waiting.map((item, index) => {
            const photoNumber = index + 1;
            const key = item.uploadId ?? item.clientQueueId;
            const card = cardFor(key);
            const needsAlt = card.altText.trim() === '';
            const hint = hintFor(card.altText, photoNumber, {
              productTitle,
              originalFilename: item.originalFilename,
              cloudinaryPublicId: item.cloudinaryPublicId,
            });
            return (
              <li key={key} className="alt-panel__card">
                <span
                  className="alt-panel__thumb"
                  style={{ backgroundColor: item.dominantHex ?? 'var(--color-surface-sunken)' }}
                  aria-hidden="true"
                />
                <div className="alt-panel__body">
                  <p className="alt-panel__caption">
                    Photo {photoNumber}
                    {needsAlt && (
                      <span className="alt-panel__needs" role="status">
                        Needs alt text
                      </span>
                    )}
                  </p>

                  <label className="console-form__label" htmlFor={`alt-role-${key}`}>
                    What does this photo show?
                  </label>
                  <select
                    id={`alt-role-${key}`}
                    className="console-form__input"
                    value={card.role}
                    disabled={card.busy || locked}
                    onChange={(event) => patch(key, { role: event.target.value as MediaRole })}
                  >
                    <option value="" disabled>
                      Choose a role…
                    </option>
                    {MEDIA_ROLE_ORDER.map((role) => (
                      <option key={role} value={role}>
                        {roleLabel(role)}
                      </option>
                    ))}
                  </select>

                  <label className="console-form__label" htmlFor={`alt-text-${key}`}>
                    Description (alt text)
                  </label>
                  <textarea
                    id={`alt-text-${key}`}
                    className="console-form__textarea"
                    value={card.altText}
                    disabled={card.busy || locked}
                    rows={2}
                    onChange={(event) => patch(key, { altText: event.target.value })}
                  />
                  <p className="console-form__hint">{ADM_047_HELPER}</p>

                  {hint !== null && (
                    <p className="editor-panel__warning" role="status">
                      {hint}
                    </p>
                  )}
                  {card.error !== null && (
                    <p className="console-form__err" role="alert">
                      {card.error}
                    </p>
                  )}

                  <div className="editor-panel__actions">
                    <button
                      type="button"
                      className="editor-panel__button editor-panel__button--primary"
                      disabled={card.busy || locked}
                      onClick={() => void attach(item, photoNumber)}
                    >
                      {card.busy ? 'Adding…' : 'Add this photo to the piece'}
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {locked && (
        <p className="publish-panel__reason" role="status">
          {lockedReason}
        </p>
      )}
    </section>
  );
}
