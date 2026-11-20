import type { DimensionsMm, Unit } from '@repo/core';
import {
  formatDimensions,
  formatLength,
  formatWeight,
  formatWeightMetric,
  longestSideOf,
  DEPTH_TRIVIAL_UNDER_MM,
  SIZE_CLASS_LABELS,
  SIZE_CLASS_LABELS_IN,
  sizeClassFor,
} from '@repo/core';
import type { ReactNode } from 'react';

import { ScaleDiagram } from './scale-diagram';
import { UnitToggle } from './unit-toggle';

/**
 * Dimensions, the table and the weight line (phase 10B §2.4; PRD §7.13.3/§7.13.4; §7.1
 * rows 6–7). Server-rendered; the ONLY client machinery on this surface is the
 * `UnitToggle`, and it changes CSS, not markup.
 *
 * Every value renders in BOTH units at once — `.u-cm` / `.u-in` stacked in one
 * inline-grid cell, so the column is reserved at the widest string and the toggle changes
 * `display`d truth, never layout (zero CLS, §7.13.2). A row with no value is ABSENT — no
 * "—", no "N/A" (§2.4).
 *
 * Two §7.13.3 rows are deliberately NOT here, flagged as data-model findings in the 10B
 * report rather than fabricated (NN-10 — an estimated packed weight is a lie in the
 * shipping quote):
 *  - "Packed box" and the §7.13.4 "Packed" weight: NO packed-box or packed-weight field
 *    exists anywhere in the schema. Omitted, never derived.
 *  - "Hanging drop": no field carries it. Omitted.
 * "Framed dimensions" renders only on a resolved `frame` variant — and a frame variant
 * carries exactly ONE `dimensionsMmJson` (its framed size), so until a schema phase adds
 * a separate unframed measurement the row restates the resolved dimensions under the
 * honest label.
 */

/** One value in both units, stacked so the widest reserves the column (zero CLS). */
function UnitPair({ cm, inch }: { readonly cm: string; readonly inch: string }) {
  return (
    <span className="ui-unit-pair">
      <span className="u-cm">{cm}</span>
      <span className="u-in">{inch}</span>
    </span>
  );
}

/**
 * The per-variant slice: diagram → table → weight, all from the ONE resolved variant the
 * page passes (§2.5 — no query here, no fetch, no derivation beyond formatting).
 */
export function VariantDimensions({
  productTitle,
  variantSlug,
  dims,
  weightGrams,
  framed,
  categorySlugs,
}: {
  readonly productTitle: string;
  readonly variantSlug: string;
  /** Already through `parseDimensionsMm` at the call site — null means NO table, NO diagram. */
  readonly dims: DimensionsMm | null;
  readonly weightGrams: number;
  /** The resolved variant is a `frame` variant (`isFrameVariant` at the call site). */
  readonly framed: boolean;
  readonly categorySlugs: readonly string[];
}) {
  const longest = dims === null ? null : longestSideOf(dims);
  const sizeClass = longest === null ? null : sizeClassFor(longest);

  return (
    <div className="ui-dimensions__variant" data-testid="variant-dimensions">
      {dims !== null && sizeClass !== null && (
        <ScaleDiagram
          productTitle={productTitle}
          dims={dims}
          sizeClass={sizeClass}
          categorySlugs={categorySlugs}
          idSuffix={variantSlug}
        />
      )}

      {dims !== null && longest !== null && sizeClass !== null && (
        <dl className="ui-dimensions__table" data-testid="dimensions-table">
          <div className="ui-dimensions__row">
            <dt className="text-label text-ink-secondary">
              {dims.d >= DEPTH_TRIVIAL_UNDER_MM ? 'Width × Height × Depth' : 'Width × Height'}
            </dt>
            <dd className="m-0 text-body-m text-ink-primary">
              <UnitPair cm={formatDimensions(dims, 'cm')} inch={formatDimensions(dims, 'in')} />
            </dd>
          </div>
          <div className="ui-dimensions__row">
            <dt className="text-label text-ink-secondary">Longest side</dt>
            <dd className="m-0 text-body-m text-ink-primary">
              <UnitPair cm={formatLength(longest, 'cm')} inch={formatLength(longest, 'in')} />
            </dd>
          </div>
          <div className="ui-dimensions__row">
            <dt className="text-label text-ink-secondary">Size class</dt>
            {/* The band label follows the cm/in toggle (bands are defined in cm). */}
            <dd className="m-0 text-body-m text-ink-primary">
              <UnitPair cm={SIZE_CLASS_LABELS[sizeClass]} inch={SIZE_CLASS_LABELS_IN[sizeClass]} />
            </dd>
          </div>
          {framed && (
            <div className="ui-dimensions__row">
              <dt className="text-label text-ink-secondary">Framed dimensions</dt>
              <dd className="m-0 text-body-m text-ink-primary">
                <UnitPair cm={formatDimensions(dims, 'cm')} inch={formatDimensions(dims, 'in')} />
              </dd>
            </div>
          )}
        </dl>
      )}

      {weightGrams > 0 && (
        <p
          className="ui-dimensions__weight m-0 text-body-m text-ink-primary"
          data-testid="weight-line"
        >
          <strong>Weight</strong>{' '}
          <UnitPair cm={formatWeightMetric(weightGrams)} inch={formatWeight(weightGrams, 'in')} />
        </p>
      )}
    </div>
  );
}

/**
 * The §7.1 row-6 section: heading, the one `UnitToggle`, then the per-variant content the
 * page composes (one `VariantDimensions` per variant, scoped by the 9c selection panes on
 * multi-variant Products).
 */
export function DimensionsModule({
  initialUnits,
  children,
}: {
  readonly initialUnits: Unit;
  readonly children: ReactNode;
}) {
  return (
    <section
      className="ui-dimensions"
      data-testid="dimensions-module"
      aria-labelledby="dimensions-heading"
    >
      <div className="ui-dimensions__head">
        <h2 id="dimensions-heading" className="m-0 font-display text-heading-m">
          Dimensions
        </h2>
        <UnitToggle initialUnits={initialUnits} />
      </div>
      {children}
    </section>
  );
}
