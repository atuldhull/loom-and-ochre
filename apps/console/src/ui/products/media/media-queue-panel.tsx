'use client';

import { decideZoomAsset, type MediaRole } from '@repo/core';
import { useRef, useState } from 'react';

import { MEDIA_QUEUE_PANEL_ID } from '../gate-focus';

import { MEDIA_ROLES_COPY, SCALE_ROLES, roleLabel } from './media-roles-copy';
import type { QueueItemView } from './use-media-queue';

/**
 * MediaQueuePanel (phase 35h §2.3) — the photographs panel: the two ADM-046 entry points, the honest
 * upload queue (real progress, named failures, per-file Retry), the eight roles as a CHECKLIST with a
 * reason each (FR-PDP-002), and the gallery of attached photographs with a KEYBOARD reorder (Move up
 * / Move down / Position — a drag-only reorder fails review, WCAG 2.5.7), a guarded delete, and the
 * zoom job's "too small to zoom" state. A null `zoomAssetPublicId` is NORMAL, never an error.
 *
 * `dominantHex` is the load placeholder (base64 LQIP stays deferred — 35e §3). This component
 * RENDERS; the server is the system of record and every mutation reloads the server truth.
 */

/** One attached photograph, as the server reports it. */
export type AttachedMedia = {
  readonly id: string;
  readonly role: MediaRole;
  readonly altText: string;
  readonly width: number;
  readonly height: number;
  readonly dominantHex: string | null;
  readonly zoomAssetPublicId: string | null;
  readonly position: number;
  readonly version: number;
};

function placeholderStyle(dominantHex: string | null): React.CSSProperties {
  return { backgroundColor: dominantHex ?? 'var(--color-surface-sunken)' };
}

/** The zoom job's "too small" line, derived from the persisted role + dimensions (pure, no vendor). */
function zoomTooSmallMessage(media: AttachedMedia): string | null {
  const decision = decideZoomAsset({ role: media.role, width: media.width, height: media.height });
  return decision.status === 'TOO_SMALL' ? decision.message : null;
}

export function MediaQueuePanel({
  items,
  attached,
  failure,
  inFlight,
  uploadsUnavailable,
  onChoose,
  onRetry,
  onRetryAll,
  onReorder,
  onDelete,
  busy,
  locked,
  lockedReason,
}: {
  readonly items: readonly QueueItemView[];
  readonly attached: readonly AttachedMedia[];
  readonly failure: { readonly failedCount: number; readonly total: number; readonly message: string } | null;
  readonly inFlight: number;
  readonly uploadsUnavailable: string | null;
  readonly onChoose: (files: readonly File[]) => void;
  readonly onRetry: (clientQueueId: string) => void;
  readonly onRetryAll: () => void;
  readonly onReorder: (orderedIds: readonly string[]) => void;
  readonly onDelete: (media: AttachedMedia) => void;
  readonly busy: boolean;
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const coveredRoles = new Set(attached.map((m) => m.role));
  const hasScale = SCALE_ROLES.some((role) => coveredRoles.has(role));

  const orderedIds = attached.map((m) => m.id);
  const move = (index: number, delta: number): void => {
    const target = index + delta;
    if (target < 0 || target >= orderedIds.length) return;
    const next = [...orderedIds];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved!);
    onReorder(next);
  };
  const moveTo = (index: number, position: number): void => {
    if (position === index) return;
    const next = [...orderedIds];
    const [moved] = next.splice(index, 1);
    next.splice(position, 0, moved!);
    onReorder(next);
  };

  const uploading = items.filter((item) => item.status === 'UPLOADING' || item.status === 'PENDING');
  const failed = items.filter((item) => item.status === 'FAILED');
  const disabled = busy || locked || uploadsUnavailable !== null;

  return (
    <section
      id={MEDIA_QUEUE_PANEL_ID}
      className="editor-panel"
      tabIndex={-1}
      aria-labelledby="panel-media-title"
    >
      <h2 id="panel-media-title" className="editor-panel__title">
        Photographs
      </h2>
      <p className="editor-panel__note">
        Take or choose photographs of this piece. They upload straight from your phone and keep going
        even if you close this page or lose signal for a moment.
      </p>

      {/* ── The two entry points (ADM-046) — camera and gallery are NOT the same button. ───────── */}
      <div className="media-entry">
        <input
          ref={cameraRef}
          className="media-entry__file"
          type="file"
          accept="image/*"
          capture="environment"
          aria-label="Take a photo with the camera"
          tabIndex={-1}
          onChange={(event) => {
            onChoose([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <input
          ref={galleryRef}
          className="media-entry__file"
          type="file"
          accept="image/*"
          multiple
          aria-label="Choose photos from the gallery"
          tabIndex={-1}
          onChange={(event) => {
            onChoose([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          className="editor-panel__button editor-panel__button--primary media-entry__button"
          disabled={disabled}
          onClick={() => cameraRef.current?.click()}
        >
          Take a photo
        </button>
        <button
          type="button"
          className="editor-panel__button media-entry__button"
          disabled={disabled}
          onClick={() => galleryRef.current?.click()}
        >
          Choose from photos
        </button>
      </div>

      {uploadsUnavailable !== null && (
        <p className="editor-panel__warning" role="status">
          {uploadsUnavailable}
        </p>
      )}
      {locked && (
        <p className="publish-panel__reason" role="status">
          {lockedReason}
        </p>
      )}

      {/* ── The honest upload queue — real progress, no lying spinner. ──────────────────────────── */}
      {(uploading.length > 0 || failed.length > 0) && (
        <div className="media-queue" aria-live="polite">
          {inFlight > 0 && (
            <p className="media-queue__status" role="status">
              {inFlight === 1 ? 'Uploading 1 photo…' : `Uploading ${String(inFlight)} photos…`}
            </p>
          )}
          <ul className="media-queue__list">
            {uploading.map((item) => (
              <li key={item.clientQueueId} className="media-queue__item">
                <span className="media-queue__name">{item.originalFilename}</span>
                <span className="media-queue__bar" aria-hidden="true">
                  <span
                    className="media-queue__bar-fill"
                    style={{ width: `${String(Math.round(item.progress * 100))}%` }}
                  />
                </span>
                <span className="media-queue__pct">
                  {item.status === 'UPLOADING'
                    ? `${String(Math.round(item.progress * 100))}%`
                    : 'Waiting…'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ── Failures: named, counted, individually retryable (criterion 9). ────────────────────── */}
      {failure !== null && (
        <div className="media-failure" role="alert">
          <p className="media-failure__lead">{failure.message}</p>
          <button
            type="button"
            className="editor-panel__button editor-panel__button--primary"
            disabled={disabled}
            onClick={onRetryAll}
          >
            Retry all
          </button>
          <ul className="media-failure__list">
            {failed.map((item) => (
              <li key={item.clientQueueId} className="media-failure__item">
                <span className="media-queue__name">{item.originalFilename}</span>
                <span className="media-failure__why">{item.errorMessage ?? 'It did not upload.'}</span>
                <button
                  type="button"
                  className="editor-panel__button"
                  disabled={disabled}
                  onClick={() => onRetry(item.clientQueueId)}
                >
                  Retry
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ── The eight roles as a checklist with a reason each (FR-PDP-002). ────────────────────── */}
      <div className="media-roles">
        <h3 className="editor-panel__subtitle">The eight shots a collector looks for</h3>
        <ul className="media-roles__list">
          {MEDIA_ROLES_COPY.map((entry) => {
            const covered = coveredRoles.has(entry.role);
            return (
              <li key={entry.role} className="media-roles__item">
                <span
                  className={`media-roles__tick media-roles__tick--${covered ? 'on' : 'off'}`}
                  aria-hidden="true"
                >
                  {covered ? '✓' : '○'}
                </span>
                <span className="media-roles__body">
                  <span className="media-roles__label">
                    {entry.label}
                    {entry.required && <span className="media-roles__req"> · needed to publish</span>}
                    <span className="media-roles__state">
                      {covered ? ' — added' : ' — not added yet'}
                    </span>
                  </span>
                  <span className="media-roles__reason">{entry.reason}</span>
                </span>
              </li>
            );
          })}
        </ul>
        {!hasScale && attached.length > 0 && (
          <p className="editor-panel__note">
            One of “In a room, to scale” or “In a hand or on a body” is needed to publish — a shopper
            has to be able to tell how big it is.
          </p>
        )}
      </div>

      {/* ── The attached gallery: reorder (keyboard), delete (guarded), zoom state. ─────────────── */}
      {attached.length > 0 && (
        <div className="media-gallery">
          <h3 className="editor-panel__subtitle">The photographs on this piece, in order</h3>
          <ol className="media-gallery__list">
            {attached.map((media, index) => {
              const tooSmall = zoomTooSmallMessage(media);
              return (
                <li key={media.id} className="media-gallery__item">
                  <span
                    className="media-gallery__thumb"
                    style={placeholderStyle(media.dominantHex)}
                    aria-hidden="true"
                  />
                  <div className="media-gallery__body">
                    <p className="media-gallery__role">{roleLabel(media.role)}</p>
                    <p className="media-gallery__alt">{media.altText}</p>
                    {tooSmall !== null && (
                      <p className="editor-panel__warning media-gallery__zoom" role="status">
                        {tooSmall}
                      </p>
                    )}
                  </div>
                  <div className="media-gallery__controls">
                    <button
                      type="button"
                      className="editor-panel__button media-gallery__move"
                      disabled={disabled || index === 0}
                      aria-label={`Move ${roleLabel(media.role)} up`}
                      onClick={() => move(index, -1)}
                    >
                      Move up
                    </button>
                    <button
                      type="button"
                      className="editor-panel__button media-gallery__move"
                      disabled={disabled || index === attached.length - 1}
                      aria-label={`Move ${roleLabel(media.role)} down`}
                      onClick={() => move(index, 1)}
                    >
                      Move down
                    </button>
                    <label className="media-gallery__position">
                      <span className="console-form__label">Position</span>
                      <select
                        className="console-form__input"
                        value={index}
                        disabled={disabled}
                        aria-label={`Position of ${roleLabel(media.role)}`}
                        onChange={(event) => moveTo(index, Number.parseInt(event.target.value, 10))}
                      >
                        {attached.map((_, position) => (
                          <option key={position} value={position}>
                            {position + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                    <DeleteControl media={media} disabled={disabled} onDelete={onDelete} />
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}

/** A guarded delete: a reason, then a passkey step-up (the kernel enforces `DELETION`). */
function DeleteControl({
  media,
  disabled,
  onDelete,
}: {
  readonly media: AttachedMedia;
  readonly disabled: boolean;
  readonly onDelete: (media: AttachedMedia) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button
        type="button"
        className="editor-panel__button editor-panel__button--quiet"
        disabled={disabled}
        onClick={() => setConfirming(true)}
      >
        Remove
      </button>
    );
  }
  return (
    <div className="media-gallery__delete">
      <p className="editor-panel__note">
        Removing a photo asks for your passkey. It is reversible from the audit log.
      </p>
      <button
        type="button"
        className="editor-panel__button editor-panel__button--quiet"
        disabled={disabled}
        onClick={() => {
          setConfirming(false);
          onDelete(media);
        }}
      >
        Remove it with your passkey
      </button>
      <button
        type="button"
        className="editor-panel__button"
        disabled={disabled}
        onClick={() => setConfirming(false)}
      >
        Keep it
      </button>
    </div>
  );
}
