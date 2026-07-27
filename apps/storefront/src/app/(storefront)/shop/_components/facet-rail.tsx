import type { FacetGroup, FacetParam, FacetValue, ParsedFacets } from '@repo/core';
import { Button } from '@repo/ui';
import Link from 'next/link';

import {
  EXPANDED_PARAMS,
  facetValueAccessibleName,
  MATERIAL_SUBGROUPS,
  VALUES_BEFORE_DISCLOSURE,
} from '../_lib/facet-view';
import { preservedFacetPairs, toggleFacetValueHref } from '../_lib/facet-urls';

/**
 * The desktop facet rail (phase 7E §2.1; PRD §6.4.7) — 240 px, sticky, left. Hidden below
 * `bp.lg`, where the sheet takes over; a `<noscript>` style in listing-page.tsx shows it
 * again for JS-off visitors at every width, because the rail is the zero-JS facet path.
 *
 * Every operative control is a real `<a href>` to the URL the selection produces (§2.7 —
 * crawlable, JS-off-complete), built through `parseFacets` so ordering is stable, and
 * progressively enhanced by `next/link` to client-side navigation. Selections apply
 * immediately: the navigation IS the application.
 *
 * The rail renders exactly the groups the repository returned and re-decides nothing
 * (§6.4.2's shown/hidden/disabled table is the repository's, 7B §2.4).
 */

const CheckGlyph = () => (
  <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false">
    <path
      d="M2 6.5 4.8 9.2 10 3.4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * One facet value. Selected/unselected values are anchors (activating navigates — tick or
 * untick). A zero-count value on a shown-disabled group is a `<button aria-disabled>`:
 * focusable, announced "Indigo, 0 pieces, unavailable" (FR-SRCH-004), and activating it does
 * nothing and changes no URL — it is information, not a control, so it is not an anchor.
 */
function FacetValueControl({
  basePath,
  parsed,
  param,
  value,
  swatch = false,
}: {
  readonly basePath: string;
  readonly parsed: ParsedFacets;
  readonly param: FacetParam;
  readonly value: FacetValue;
  readonly swatch?: boolean;
}) {
  const name = facetValueAccessibleName(value);
  const marker = swatch ? (
    // §2.6: the colour-family swatch imagery does not exist and its hexes are not tokens —
    // a neutral `surface.sunken` square beside the ALWAYS-VISIBLE name (FLOW-02: never
    // colour alone). No hex is invented here.
    <span className="ui-facet-option__swatch" aria-hidden="true" />
  ) : (
    <span className="ui-facet-option__box" aria-hidden="true">
      {value.isSelected && <CheckGlyph />}
    </span>
  );
  const count = <span className="ui-facet-option__count">({value.count})</span>;

  if (value.disabled) {
    return (
      <button
        type="button"
        aria-disabled="true"
        aria-label={name}
        className={`ui-facet-option ui-facet-option--disabled${swatch ? ' ui-facet-option--swatch' : ''}`}
      >
        {marker}
        <span>{value.label}</span>
        {count}
      </button>
    );
  }

  return (
    <Link
      prefetch={false}
      href={toggleFacetValueHref(basePath, parsed, param, value.value)}
      aria-label={name}
      aria-current={value.isSelected ? 'true' : undefined}
      className={`ui-facet-option${value.isSelected ? ' ui-facet-option--selected' : ''}${
        swatch ? ' ui-facet-option--swatch' : ''
      }`}
    >
      {marker}
      <span>{value.label}</span>
      {count}
    </Link>
  );
}

function ValueList({
  basePath,
  parsed,
  param,
  values,
  swatch = false,
}: {
  readonly basePath: string;
  readonly parsed: ParsedFacets;
  readonly param: FacetParam;
  readonly values: readonly FacetValue[];
  readonly swatch?: boolean;
}) {
  const shown = values.slice(0, VALUES_BEFORE_DISCLOSURE);
  const folded = values.slice(VALUES_BEFORE_DISCLOSURE);
  const item = (value: FacetValue) => (
    <li key={value.value}>
      <FacetValueControl
        basePath={basePath}
        parsed={parsed}
        param={param}
        value={value}
        swatch={swatch}
      />
    </li>
  );
  return (
    <ul className="ui-facet-values">
      {shown.map(item)}
      {folded.length > 0 && (
        <li>
          {/* §2.1's "Show all 10" disclosure — a native <summary> (a real disclosure button
              with expanded/collapsed semantics for free); the folded anchors stay in the DOM,
              so crawlers and JS-off visitors reach every value. */}
          <details className="ui-facet-more">
            <summary>Show all {values.length}</summary>
            <ul className="ui-facet-values">{folded.map(item)}</ul>
          </details>
        </li>
      )}
    </ul>
  );
}

/**
 * §2.6: the six price-band checkboxes PLUS the two numeric bound inputs. No slider — PRD
 * §15.6 forbids drag handles (WCAG 2.5.7/2.5.8) and overrides §6.4.2's "dual-ended range".
 * The form is a plain GET (zero-JS); the other applied facets ride as hidden inputs, except
 * `price-band` — a submitted range overrides the bands by 7A's parse rule, so forwarding
 * them would only dirty the URL on its way to the same result.
 */
function PriceRangeForm({
  basePath,
  parsed,
}: {
  readonly basePath: string;
  readonly parsed: ParsedFacets;
}) {
  const preserved = preservedFacetPairs(parsed).filter(
    ([name]) => name !== 'price-band' && name !== 'price-min' && name !== 'price-max',
  );
  // Computed OUTSIDE the JSX: a bigint expression inside a JSX attribute crashes
  // jsx-ast-utils' static evaluator (the jsx-a11y rules walk attribute values).
  const min = parsed.facets.priceMinMinor;
  const max = parsed.facets.priceMaxMinor;
  const minMajor = min === null ? '' : String(min / 100n);
  const maxMajor = max === null ? '' : String(max / 100n);
  return (
    <form method="get" action={basePath} className="ui-price-range">
      {preserved.map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {parsed.sort !== 'featured' && <input type="hidden" name="sort" value={parsed.sort} />}
      <label className="ui-price-range__field">
        <span className="text-body-s text-ink-secondary">Min price</span>
        <input
          className="ui-input"
          type="number"
          inputMode="numeric"
          name="price-min"
          min={0}
          defaultValue={minMajor}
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
          defaultValue={maxMajor}
        />
      </label>
      {/* Named apart from the sort form's "Apply" — two controls, two accessible names. */}
      <Button type="submit" variant="secondary" size="sm" aria-label="Apply price range">
        Apply
      </Button>
    </form>
  );
}

function GroupBody({
  basePath,
  parsed,
  group,
  occasionGroup,
}: {
  readonly basePath: string;
  readonly parsed: ParsedFacets;
  readonly group: FacetGroup;
  readonly occasionGroup: FacetGroup | null;
}) {
  if (group.param === 'material') {
    // §2.6: Material renders grouped Paint & pigment / Surface. Sub-groups are small, so the
    // >8 disclosure never applies inside them.
    return (
      <>
        {MATERIAL_SUBGROUPS.map((subgroup) => {
          const values = group.values.filter((value) => subgroup.member(value.value));
          if (values.length === 0) return null;
          return (
            <div key={subgroup.heading}>
              <p className="ui-facet-subheading">{subgroup.heading}</p>
              <ValueList basePath={basePath} parsed={parsed} param={group.param} values={values} />
            </div>
          );
        })}
      </>
    );
  }

  if (group.param === 'gifting') {
    // §2.6: the Gifting group is the single gift-ready checkbox plus the seven occasion
    // values as sub-checkboxes — emitted on the `occasion` param; `gifting` only ever
    // carries `gift-ready`.
    return (
      <>
        <ValueList basePath={basePath} parsed={parsed} param={group.param} values={group.values} />
        {occasionGroup !== null && occasionGroup.values.length > 0 && (
          <div>
            <p className="ui-facet-subheading">For an occasion</p>
            <ValueList
              basePath={basePath}
              parsed={parsed}
              param={occasionGroup.param}
              values={occasionGroup.values}
            />
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <ValueList
        basePath={basePath}
        parsed={parsed}
        param={group.param}
        values={group.values}
        swatch={group.param === 'colour-family'}
      />
      {group.param === 'price-band' && <PriceRangeForm basePath={basePath} parsed={parsed} />}
    </>
  );
}

export function FacetRail({
  basePath,
  parsed,
  groups,
}: {
  readonly basePath: string;
  readonly parsed: ParsedFacets;
  readonly groups: readonly FacetGroup[];
}) {
  if (groups.length === 0) return null;
  const occasionGroup = groups.find((group) => group.param === 'occasion') ?? null;
  return (
    <aside className="ui-facet-rail" aria-label="Filters">
      {groups.map((group) => (
        <details
          key={group.param}
          className="ui-facet-group"
          open={EXPANDED_PARAMS.has(group.param)}
        >
          <summary className="ui-facet-group__summary">{group.label}</summary>
          <div className="ui-facet-group__body">
            <GroupBody
              basePath={basePath}
              parsed={parsed}
              group={group}
              occasionGroup={occasionGroup}
            />
          </div>
        </details>
      ))}
    </aside>
  );
}
