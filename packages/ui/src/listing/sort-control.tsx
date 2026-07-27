import { Button } from '../primitives/button';
import { cn } from '../cn';

/**
 * The sort control (phase 7D §2.4, MOVED to `ui/` and generalised in phase 13a — one sort
 * control in the repo, never a fork; PRD §6.5.1/§6.5.3) — a native `<select>` with a VISIBLE
 * "Sort" label inside a `<form method="get">`: it navigates to a real URL and works with
 * JavaScript disabled.
 *
 * The option list is the CALLER's closed key set (the PLP passes its five keys from
 * `core/catalog/sort.ts`; the collection page passes `Curated` + the collection keys) —
 * this component renders what it is given and decides nothing.
 *
 * Changing sort preserves whatever the caller wants preserved (`preservedPairs` ride as
 * hidden inputs) and resets to page 1 (`page` is deliberately never a pair). Pass-throughs
 * (`utm_*`, …) are NOT forwarded — they appear in no internal link, ever. The hidden inputs
 * are split around the select so the browser serialises the GET query in canonical
 * (alphabetical) order — the submit lands directly on the canonical URL.
 *
 * `visibleBelowLg`: the PLP hides this control below `bp.lg` (the mobile radio sheet takes
 * over, 7E §2.5) — the `ui-plp-sort` hook lets the PLP's `<noscript>` style bring it back
 * when the sheet cannot open. The collection page has no sheet (sort is the whole control
 * bar, 13a §2.3), so it keeps the control visible at every width.
 */
export function SortControl({
  basePath,
  current,
  options,
  preservedPairs = [],
  visibleBelowLg = false,
}: {
  readonly basePath: string;
  /** The current sort key — the select's default value. */
  readonly current: string;
  /** The closed `[key, label]` list, in render order. */
  readonly options: readonly (readonly [string, string])[];
  /** Extra query pairs to survive the sort change (the PLP's applied facets). */
  readonly preservedPairs?: readonly (readonly [string, string])[];
  readonly visibleBelowLg?: boolean;
}) {
  const beforeSort = preservedPairs.filter(([name]) => name < 'sort');
  const afterSort = preservedPairs.filter(([name]) => name > 'sort');
  const hidden = ([name, value]: readonly [string, string]) => (
    <input key={name} type="hidden" name={name} value={value} />
  );

  return (
    <form
      method="get"
      action={basePath}
      className={cn('ui-plp-sort items-center gap-3', visibleBelowLg ? 'flex' : 'hidden lg:flex')}
    >
      {beforeSort.map(hidden)}
      <label htmlFor="plp-sort" className="text-label text-ink-secondary">
        Sort
      </label>
      <select id="plp-sort" name="sort" defaultValue={current} className="ui-input">
        {options.map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
      {afterSort.map(hidden)}
      <Button type="submit" variant="secondary" size="sm">
        Apply
      </Button>
    </form>
  );
}
