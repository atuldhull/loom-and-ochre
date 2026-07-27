import { ImageFrame } from '../media/image-frame';

/**
 * Materials & provenance (phase 10a §2.2; PRD §7.12, §12.1.2 FR-PDP-601, §3.1.3
 * FR-PDP-009). Three surfaces in one block, in order: the four labelled §12.1.2 story
 * blocks (present-only) with the maker's-mark photograph; the §7.12.1 `·`-separated
 * provenance line; the §7.12.2 materials table.
 *
 * The view model is built at the call site (apps' `trust-modules.ts`) from the ONE page
 * read — this component renders exactly what it is given and decides nothing. NO
 * PLACEHOLDER EVER RENDERS: an absent value is an absent row — no em dash, no "N/A", no
 * empty `<dd>` (AC 5). On a `toys` Product the Age-suitability and Fill rows arrive in
 * these same rows, in the main content, never in an accordion (§7.12.2 FR-PDP-018 —
 * dormant at launch, no toy Categories exist). `Media.caption` does not exist (canon
 * §8.2 #9 — the phantom held a fourth time), so the maker's-mark shot carries its alt
 * text and no caption.
 */

export type ProvenanceBlock = {
  readonly label: string;
  readonly body: string;
};

export type MaterialsRow = {
  readonly label: string;
  readonly value: string;
};

export type MakersMarkImage = {
  readonly src: string;
  readonly srcSet?: string;
  readonly sizes?: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
};

export function ProvenanceModule({
  blocks,
  makersMark,
  line,
  rows,
}: {
  readonly blocks: readonly ProvenanceBlock[];
  readonly makersMark: MakersMarkImage | null;
  readonly line: string | null;
  readonly rows: readonly MaterialsRow[];
}) {
  if (blocks.length === 0 && makersMark === null && line === null && rows.length === 0) {
    return null;
  }
  return (
    <section
      className="ui-provenance"
      data-testid="provenance-module"
      aria-labelledby="provenance-heading"
    >
      <h2 id="provenance-heading" className="m-0 font-display text-heading-m">
        Materials and provenance
      </h2>

      {blocks.length > 0 && (
        <div className="ui-provenance__blocks">
          {blocks.map((block) => (
            <div key={block.label} className="ui-provenance__block">
              <h3 className="m-0 text-heading-s">{block.label}</h3>
              <p className="m-0 text-body-m text-ink-primary">{block.body}</p>
            </div>
          ))}
        </div>
      )}

      {/* Phase 15e: the ONE image component — the maker's mark keeps its box either way. */}
      {makersMark !== null && (
        <ImageFrame
          source={makersMark}
          seed="makers-mark"
          ratio={`${String(makersMark.width)} / ${String(makersMark.height)}`}
          // Geometry is DATA from the Media row, not a styled colour (06c's recorded decision).
          frameStyle={{ width: `${String(makersMark.width)}px` }}
          frameClassName="ui-provenance__makers-mark"
          loading="lazy"
          decoding="async"
        />
      )}

      {line !== null && (
        <p
          className="ui-provenance__line m-0 text-body-m text-ink-primary"
          data-testid="provenance-line"
        >
          <strong>{line}</strong>
        </p>
      )}

      {rows.length > 0 && (
        <dl className="ui-provenance__table" data-testid="materials-table">
          {rows.map((row) => (
            <div key={row.label} className="ui-provenance__row">
              <dt className="text-label text-ink-secondary">{row.label}</dt>
              <dd className="m-0 text-body-m text-ink-primary">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
