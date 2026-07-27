'use client';

import { entryById, entryForRoute, type RunbookEntry } from '@repo/core/runbook';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * RunbookSheet — the header `Help` button come alive (phase 34e §2.3; ADM-020, A11Y-ADM-10).
 *
 * 34a left `Help` inert; this is where it opens the Runbook, **already at the entry that documents
 * the route you are on**. On `/` it opens `today`; on `/orders` it opens `ship-an-order`; and
 * `?help={id}` deep-links straight to any entry.
 *
 * **Same accessibility as 34a's More sheet and 34d's conflict dialog**: a native `<dialog>` opened
 * with `showModal()`, so focus is trapped, the background is `inert` (the top layer), `Esc` closes
 * it, and — via the one `close` handler — focus returns to the `Help` trigger. No custom trap.
 *
 * **All the client sees is data.** The entries arrive as a prop, already parsed to blocks on the
 * server (`server/runbook.ts`); this component renders plain elements and pulls in NO markdown
 * parser (PERF-ADM-01/02). Route matching is the pure `@repo/core/runbook` helper. Opening and
 * closing touch only the URL bar (`history.replaceState`) — there is no runtime fetch on the
 * request path, and no server round-trip to read a help page.
 */

/** The deep-link query key: `?help=change-a-price` opens that entry (§2.3). */
const HELP_PARAM = 'help';

const TITLE_ID = 'console-runbook-title';

export function RunbookSheet({ entries }: { readonly entries: readonly RunbookEntry[] }) {
  const pathname = usePathname();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const initialised = useRef(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  const activeEntry = activeId === null ? undefined : entryById(entries, activeId);

  /** Reflect the open entry in the URL WITHOUT navigating — the link stays shareable, but there is
   *  no server round-trip (the layout is `force-dynamic`, so a real navigation would re-render it). */
  const setHelpParam = useCallback((id: string | null): void => {
    const url = new URL(window.location.href);
    if (id === null) url.searchParams.delete(HELP_PARAM);
    else url.searchParams.set(HELP_PARAM, id);
    window.history.replaceState(window.history.state, '', url);
  }, []);

  // Open the modal whenever an entry becomes active. `showModal()` traps focus and inerts the
  // background; a runtime without top-layer support (jsdom) falls back to inline `open` so the
  // content is still reachable — the browser always takes `showModal()`, and the axe/e2e specs
  // prove the trap, the `inert` background and Esc-closes (A11Y-ADM-10).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null || activeId === null || dialog.open) return;
    try {
      dialog.showModal();
    } catch {
      dialog.open = true;
    }
  }, [activeId]);

  // Honour a deep link (`?help={id}`) once, on mount. Reading `window.location` rather than
  // `useSearchParams()` keeps this fully client-side (no Suspense de-opt) and opens the sheet with
  // no server work.
  useEffect(() => {
    if (initialised.current) return;
    initialised.current = true;
    const id = new URL(window.location.href).searchParams.get(HELP_PARAM);
    if (id !== null && entryById(entries, id) !== undefined) {
      setActiveId(id);
    }
  }, [entries]);

  // Native `<dialog>` fires `close` on Esc AND on `.close()`. One handler clears the state, strips
  // the `?help` param and returns focus to `Help`, however the sheet was dismissed.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return undefined;
    const onClose = (): void => {
      setActiveId(null);
      setHelpParam(null);
      triggerRef.current?.focus();
    };
    dialog.addEventListener('close', onClose);
    return () => {
      dialog.removeEventListener('close', onClose);
    };
  }, [setHelpParam]);

  const onHelpClick = useCallback((): void => {
    // Most-specific route match; the `who-to-call` entry carries the catch-all `*`, so there is
    // always an answer (ADM-020).
    const entry = entryForRoute(entries, pathname);
    if (entry === undefined) return;
    setActiveId(entry.id);
    setHelpParam(entry.id);
  }, [entries, pathname, setHelpParam]);

  const closeSheet = useCallback((): void => {
    dialogRef.current?.close();
  }, []);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="console-header__help"
        aria-haspopup="dialog"
        aria-expanded={activeId !== null}
        onClick={onHelpClick}
      >
        Help
      </button>

      <dialog ref={dialogRef} className="console-runbook" aria-labelledby={TITLE_ID}>
        <div className="console-runbook__head">
          <h2 id={TITLE_ID} className="console-runbook__title">
            {activeEntry?.title ?? 'Help'}
          </h2>
          <button type="button" className="console-runbook__close" onClick={closeSheet}>
            Close
          </button>
        </div>
        {activeEntry !== undefined && (
          <div className="console-runbook__body">
            {activeEntry.blocks.map((block, index) =>
              block.kind === 'paragraph' ? (
                <p key={`${activeEntry.id}-b${String(index)}`} className="console-runbook__p">
                  {block.text}
                </p>
              ) : (
                <ul key={`${activeEntry.id}-b${String(index)}`} className="console-runbook__list">
                  {block.items.map((item, itemIndex) => (
                    <li key={`${activeEntry.id}-b${String(index)}-i${String(itemIndex)}`}>{item}</li>
                  ))}
                </ul>
              ),
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
