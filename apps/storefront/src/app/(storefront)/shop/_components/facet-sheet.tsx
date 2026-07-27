'use client';

import type { FacetGroup, FacetValue } from '@repo/core';
import { Button } from '@repo/ui';
import { useEffect, useMemo, useRef, useState } from 'react';

import { facetValueAccessibleName, MATERIAL_SUBGROUPS, pluralPieces } from '../_lib/facet-view';

/**
 * The mobile filter sheet (phase 7E §2.2; PRD §6.4.6, §15.6) — a native `<dialog>` opened
 * with `showModal()` (focus moves in, is trapped, the background is inert, Esc closes,
 * focus returns to the trigger — all platform, all free), ≤ 85 vh, accordion groups.
 *
 * Selections are STAGED (FR-SRCH-006): ticking updates the count on the footer button —
 * fetched from the server's own render of the staged URL, so it is a true, live count
 * (NN-02), never a client-side guess — and NOTHING applies until "Show N pieces" submits
 * the plain GET form. Dismissing (×, Esc, scrim, swipe-down — four ways, WCAG 2.5.7)
 * applies nothing; the pending selection survives a dismiss for the next open (§15.6).
 */

export type SheetInit = {
  readonly values: Readonly<Record<string, readonly string[]>>;
  /** Major units as typed in the URL; '' when unset. */
  readonly priceMin: string;
  readonly priceMax: string;
};

type Staged = {
  readonly values: Readonly<Record<string, readonly string[]>>;
  readonly priceMin: string;
  readonly priceMax: string;
};

/** The staged state as a query string — order-free; the server canonicalises. */
function stagedQueryOf(staged: Staged, sort: string): string {
  const params = new URLSearchParams();
  for (const [param, values] of Object.entries(staged.values)) {
    if (values.length > 0) params.set(param, [...values].sort().join(','));
  }
  if (staged.priceMin.trim() !== '') params.set('price-min', staged.priceMin.trim());
  if (staged.priceMax.trim() !== '') params.set('price-max', staged.priceMax.trim());
  if (sort !== 'featured') params.set('sort', sort);
  return params.toString();
}

function OptionRow({
  param,
  value,
  checked,
  onToggle,
  swatch = false,
}: {
  readonly param: string;
  readonly value: FacetValue;
  readonly checked: boolean;
  readonly onToggle: () => void;
  readonly swatch?: boolean;
}) {
  const name = facetValueAccessibleName(value);
  if (value.disabled) {
    // FR-SRCH-004: focusable and announced, never display:none — and it stages nothing.
    return (
      <label className="ui-filter-sheet__option ui-facet-option--disabled">
        <input
          type="checkbox"
          className="ui-checkbox"
          aria-disabled="true"
          aria-label={name}
          checked={false}
          onChange={() => undefined}
          onClick={(event) => {
            event.preventDefault();
          }}
        />
        {swatch && <span className="ui-facet-option__swatch" aria-hidden="true" />}
        <span>{value.label}</span>
        <span className="ui-facet-option__count">({value.count})</span>
      </label>
    );
  }
  return (
    <label className="ui-filter-sheet__option">
      <input
        type="checkbox"
        className="ui-checkbox"
        // The same value can render twice (the occasion sub-list under Gifting, §2.6);
        // both instances share one staged entry, so they can never disagree.
        name={param}
        value={value.value}
        checked={checked}
        onChange={onToggle}
        aria-label={name}
      />
      {swatch && <span className="ui-facet-option__swatch" aria-hidden="true" />}
      <span>{value.label}</span>
      <span className="ui-facet-option__count">({value.count})</span>
    </label>
  );
}

export function FacetSheet({
  basePath,
  groups,
  init,
  sort,
  initialCount,
  open,
  onClose,
}: {
  readonly basePath: string;
  readonly groups: readonly FacetGroup[];
  readonly init: SheetInit;
  readonly sort: string;
  readonly initialCount: number;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const [staged, setStaged] = useState<Staged>({
    values: init.values,
    priceMin: init.priceMin,
    priceMax: init.priceMax,
  });
  const [count, setCount] = useState(initialCount);
  // §6.4.6: accordions collapsed by default except the first (Availability).
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(
    () => new Set(['availability']),
  );
  const [dragOffset, setDragOffset] = useState(0);
  const touchStartY = useRef<number | null>(null);

  const initialQuery = useMemo(
    () =>
      stagedQueryOf(
        { values: init.values, priceMin: init.priceMin, priceMax: init.priceMax },
        sort,
      ),
    [init, sort],
  );
  const stagedQuery = useMemo(() => stagedQueryOf(staged, sort), [staged, sort]);

  // The dialog element follows `open` (the menu-sheet pattern — one place opens, one closes).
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

  // Scrim tap: a click on the backdrop targets the <dialog> itself (dismissal 3 of 4).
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

  // The live count (§6.4.6 "Live counting"): the server renders the staged URL and reports
  // its own `data-plp-total` — a true count from the one counting implementation, debounced.
  useEffect(() => {
    if (!open) return undefined;
    if (stagedQuery === initialQuery) {
      setCount(initialCount);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const href = stagedQuery === '' ? basePath : `${basePath}?${stagedQuery}`;
          const response = await fetch(href, { signal: controller.signal });
          if (!response.ok) return;
          const html = await response.text();
          const match = /data-plp-total="(\d+)"/.exec(html);
          if (match?.[1] !== undefined) setCount(Number(match[1]));
        } catch {
          // aborted or offline — keep the previous count; the submit still renders the truth
        }
      })();
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, stagedQuery, initialQuery, initialCount, basePath]);

  const toggleValue = (param: string, value: string) => {
    setStaged((previous) => {
      const values = new Set(previous.values[param] ?? []);
      if (values.has(value)) values.delete(value);
      else values.add(value);
      return { ...previous, values: { ...previous.values, [param]: [...values] } };
    });
  };

  const toggleGroup = (param: string) => {
    setOpenGroups((previous) => {
      const next = new Set(previous);
      if (next.has(param)) next.delete(param);
      else next.add(param);
      return next;
    });
  };

  // Swipe-down (dismissal 4 of 4) — on the grip + header only, so the scrolling body never
  // fights it. Never the only way out (WCAG 2.5.7): ×, Esc and the scrim stand beside it.
  const onTouchStart = (event: React.TouchEvent) => {
    touchStartY.current = event.touches[0]?.clientY ?? null;
  };
  const onTouchMove = (event: React.TouchEvent) => {
    if (touchStartY.current === null) return;
    const dy = (event.touches[0]?.clientY ?? touchStartY.current) - touchStartY.current;
    setDragOffset(dy > 0 ? dy : 0);
  };
  const onTouchEnd = () => {
    const shouldClose = dragOffset > 80;
    touchStartY.current = null;
    setDragOffset(0);
    if (shouldClose) dialogRef.current?.close();
  };

  const occasionGroup = groups.find((group) => group.param === 'occasion') ?? null;

  const rows = (group: FacetGroup, param: string, values: readonly FacetValue[]) =>
    values.map((value) => (
      <OptionRow
        key={`${group.param}:${param}:${value.value}`}
        param={param}
        value={value}
        checked={(staged.values[param] ?? []).includes(value.value)}
        onToggle={() => {
          toggleValue(param, value.value);
        }}
        swatch={param === 'colour-family'}
      />
    ));

  return (
    <dialog
      ref={dialogRef}
      className="ui-filter-sheet"
      aria-label="Filters"
      style={dragOffset > 0 ? { transform: `translateY(${String(dragOffset)}px)` } : undefined}
      onClose={onClose}
    >
      <div onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
        <div className="ui-filter-sheet__grip" aria-hidden="true" />
        <div className="ui-filter-sheet__header">
          <h2 className="ui-filter-sheet__title">Filters</h2>
          <button
            type="button"
            ref={closeRef}
            className="ui-filter-sheet__close"
            aria-label="Close filters"
            onClick={() => dialogRef.current?.close()}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      </div>

      {/* A plain GET form: the browser serialises the staged checkboxes and the CN-3 layer
          settles the canonical URL — the same one-hop posture as the desktop sort form. */}
      <form method="get" action={basePath} className="ui-filter-sheet__form">
        {sort !== 'featured' && <input type="hidden" name="sort" value={sort} />}
        <div className="ui-filter-sheet__body">
          {groups.map((group) => {
            const isOpen = openGroups.has(group.param);
            const bodyId = `plp-sheet-group-${group.param}`;
            return (
              <div key={group.param} className="ui-filter-sheet__acc">
                <h3 className="m-0">
                  <button
                    type="button"
                    className="ui-filter-sheet__acc-button"
                    aria-expanded={isOpen}
                    aria-controls={bodyId}
                    onClick={() => {
                      toggleGroup(group.param);
                    }}
                  >
                    {group.label}
                  </button>
                </h3>
                {/* `hidden` collapses the view only — a staged checkbox in a collapsed group
                    still submits (hidden inputs post; disabled ones do not). */}
                <div id={bodyId} hidden={!isOpen} className="ui-filter-sheet__acc-body">
                  {group.param === 'material' ? (
                    MATERIAL_SUBGROUPS.map((subgroup) => {
                      const values = group.values.filter((value) => subgroup.member(value.value));
                      if (values.length === 0) return null;
                      return (
                        <div key={subgroup.heading}>
                          <p className="ui-facet-subheading">{subgroup.heading}</p>
                          {rows(group, group.param, values)}
                        </div>
                      );
                    })
                  ) : group.param === 'gifting' ? (
                    <>
                      {rows(group, group.param, group.values)}
                      {occasionGroup !== null && occasionGroup.values.length > 0 && (
                        <div>
                          <p className="ui-facet-subheading">For an occasion</p>
                          {rows(group, 'occasion', occasionGroup.values)}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      {rows(group, group.param, group.values)}
                      {group.param === 'price-band' && (
                        <div className="ui-price-range">
                          <label className="ui-price-range__field">
                            <span className="text-body-s text-ink-secondary">Min price</span>
                            <input
                              className="ui-input"
                              type="number"
                              inputMode="numeric"
                              name="price-min"
                              min={0}
                              value={staged.priceMin}
                              onChange={(event) => {
                                setStaged((previous) => ({
                                  ...previous,
                                  priceMin: event.target.value,
                                }));
                              }}
                            />
                          </label>
                          <label className="ui-price-range__field">
                            <span className="text-body-s text-ink-secondary">Max price</span>
                            <input
                              className="ui-input"
                              type="number"
                              inputMode="numeric"
                              name="price-max"
                              min={0}
                              value={staged.priceMax}
                              onChange={(event) => {
                                setStaged((previous) => ({
                                  ...previous,
                                  priceMax: event.target.value,
                                }));
                              }}
                            />
                          </label>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="ui-filter-sheet__footer">
          <button
            type="button"
            className="ui-filter-sheet__clear"
            onClick={() => {
              setStaged({ values: {}, priceMin: '', priceMax: '' });
            }}
          >
            Clear all
          </button>
          {count === 0 ? (
            <Button
              type="submit"
              id="plp-sheet-apply"
              disabled
              disabledReason="Loosen a filter, or tell me when there's a match."
            >
              No pieces match
            </Button>
          ) : (
            <Button type="submit" id="plp-sheet-apply">
              Show {count} {pluralPieces(count)}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}
