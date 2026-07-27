'use client';

import { Button } from '@repo/ui';
import { useEffect, useRef } from 'react';

import { SORT_OPTIONS } from '../_lib/facet-view';

/**
 * The mobile sort sheet (phase 7E §2.5; PRD §15.6) — a radio bottom sheet over the same five
 * closed keys as the desktop `<select>` (they share `SORT_OPTIONS`), in the same native
 * `<dialog>` shell as the filter sheet.
 *
 * Same rules as 7D's control: the choice rides a plain GET form, `featured` submits
 * `?sort=featured` which the CN-3 layer 301-strips (one hop), every applied filter is
 * preserved as hidden inputs split alphabetically around `sort`, and `page` is deliberately
 * absent — changing sort resets to page 1. Radios stage; "Apply" applies (an arrow-key
 * browse through the radio group must never navigate by itself).
 */
export function SortSheet({
  basePath,
  sort,
  preserved,
  open,
  onClose,
}: {
  readonly basePath: string;
  readonly sort: string;
  /** The applied facet params as [name, value] pairs, already alphabetical (7D's posture). */
  readonly preserved: readonly (readonly [string, string])[];
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      closeRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const onClick = (event: MouseEvent) => {
      if (event.target === dialog) dialog.close();
    };
    dialog.addEventListener('click', onClick);
    return () => {
      dialog.removeEventListener('click', onClick);
    };
  }, []);

  const hidden = ([name, value]: readonly [string, string]) => (
    <input key={name} type="hidden" name={name} value={value} />
  );

  return (
    <dialog ref={dialogRef} className="ui-filter-sheet" aria-label="Sort" onClose={onClose}>
      <div className="ui-filter-sheet__grip" aria-hidden="true" />
      <div className="ui-filter-sheet__header">
        <h2 className="ui-filter-sheet__title">Sort</h2>
        <button
          type="button"
          ref={closeRef}
          className="ui-filter-sheet__close"
          aria-label="Close sort"
          onClick={() => dialogRef.current?.close()}
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <form method="get" action={basePath} className="ui-filter-sheet__form">
        {preserved.filter(([name]) => name < 'sort').map(hidden)}
        <div className="ui-filter-sheet__body">
          <fieldset className="m-0 border-0 p-0">
            <legend className="ui-visually-hidden">Sort by</legend>
            {SORT_OPTIONS.map(([key, label]) => (
              <label key={key} className="ui-filter-sheet__option">
                <input
                  type="radio"
                  className="ui-radio"
                  name="sort"
                  value={key}
                  defaultChecked={key === sort}
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        </div>
        {preserved.filter(([name]) => name > 'sort').map(hidden)}
        <div className="ui-filter-sheet__footer">
          <Button type="submit">Apply</Button>
        </div>
      </form>
    </dialog>
  );
}
