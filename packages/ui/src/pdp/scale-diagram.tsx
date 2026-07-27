import type { DimensionsMm, SizeClass } from '@repo/core';
import { mmToCm, mmToInchFraction } from '@repo/core';

/**
 * The scale diagram (phase 10B §2.3; PRD §7.13.1, FR-PDP-019): a server-rendered inline
 * SVG — ZERO JS — drawing the resolved variant's `dimensionsMmJson` at true proportions
 * beside a familiar reference object at true relative scale. The whole scene lives in ONE
 * millimetre coordinate space, so "true relative scale" is geometry, not arithmetic:
 * a 400 mm sheet next to a 900 mm chair is 4/9ths its height by construction.
 *
 * The reference is chosen by size-class (§7.13.1): mini/small → a hand · medium → a dining
 * chair · large → a sofa · statement → a 2,000 mm door — with the Category overrides
 * (`toys`/`felted-objects` → always a hand; `cushions-and-throws` → always a sofa; dormant
 * under AMENDMENT-02's painting-only tree, kept because the rule is the PRD's).
 *
 * The silhouettes are four fixed `<path>` constants authored here, once — never images,
 * never fetched, never Cloudinary. Strokes: the object in `color.line.strong`, the
 * reference in `color.line.hairline`, no fills, never animated (§7.13.1). `<title>` and
 * `<desc>` are templated from the numbers and state both the size and the relation to the
 * reference (NN-03). It renders at every breakpoint — the SVG scales with its container
 * and is never `display: none` at any width.
 *
 * Dimension labels render in BOTH units (`.u-cm` / `.u-in` at identical coordinates) and
 * flip with the page's `data-units` scope — same one-paint CSS mechanism as the table,
 * zero layout shift (the SVG's box never changes).
 */

export type ScaleReferenceSlug = 'hand' | 'dining-chair' | 'sofa' | 'door';

type ScaleReference = {
  readonly slug: ScaleReferenceSlug;
  /** With its article, for prose: "a dining chair". */
  readonly noun: string;
  /** The visible caption under the silhouette. */
  readonly caption: string;
  readonly widthMm: number;
  readonly heightMm: number;
  /** The fixed silhouette, authored in this reference's own mm box (origin top-left). */
  readonly path: string;
};

/**
 * The four silhouettes — simple stroke-only line drawings at honest real-world sizes.
 * The door is the PRD's named 2,000 mm; the others are ordinary furniture-catalogue
 * measurements, fixed here so the drawing is deterministic.
 */
const REFERENCES: Readonly<Record<ScaleReferenceSlug, ScaleReference>> = {
  hand: {
    slug: 'hand',
    noun: 'a hand',
    caption: 'A hand',
    widthMm: 90,
    heightMm: 190,
    path:
      'M18,190 L18,125 L6,105 Q0,95 4,88 Q8,81 16,88 L24,102 L24,66 Q24,56 30,56 Q36,56 36,66 ' +
      'L36,100 L38,52 Q38,42 44,42 Q50,42 50,52 L50,100 L52,58 Q52,48 58,48 Q64,48 64,58 ' +
      'L64,102 L66,72 Q66,62 71,62 Q76,62 76,72 L76,190 Z',
  },
  'dining-chair': {
    slug: 'dining-chair',
    noun: 'a dining chair',
    caption: 'A dining chair',
    widthMm: 450,
    heightMm: 900,
    path:
      'M60,480 L60,20 L390,20 L390,480 M60,140 L390,140 M30,480 L420,480 L420,520 L30,520 Z ' +
      'M65,520 L65,900 M385,520 L385,900 M65,780 L385,780',
  },
  sofa: {
    slug: 'sofa',
    noun: 'a sofa',
    caption: 'A sofa',
    widthMm: 1800,
    heightMm: 850,
    path:
      'M40,820 L40,300 Q40,240 100,240 Q160,240 160,300 L160,330 L240,330 L240,120 ' +
      'Q240,60 300,60 L1500,60 Q1560,60 1560,120 L1560,330 L1640,330 L1640,300 ' +
      'Q1640,240 1700,240 Q1760,240 1760,300 L1760,820 Z ' +
      'M160,560 L1640,560 M900,330 L900,560 M140,820 L140,850 M1660,820 L1660,850',
  },
  door: {
    slug: 'door',
    noun: 'a standard door',
    caption: 'A standard door (2 m)',
    widthMm: 900,
    heightMm: 2000,
    path: 'M40,0 L860,0 L860,2000 L40,2000 Z M732,1050 a28,28 0 1 0 56,0 a28,28 0 1 0 -56,0',
  },
};

/** §7.13.1's mapping: Category overrides size-class; size-class decides otherwise. */
export function referenceFor(
  sizeClass: SizeClass,
  categorySlugs: readonly string[],
): ScaleReferenceSlug {
  if (categorySlugs.includes('toys') || categorySlugs.includes('felted-objects')) return 'hand';
  if (categorySlugs.includes('cushions-and-throws')) return 'sofa';
  switch (sizeClass) {
    case 'mini':
    case 'small':
      return 'hand';
    case 'medium':
      return 'dining-chair';
    case 'large':
      return 'sofa';
    case 'statement':
      return 'door';
  }
}

/**
 * The templated relation clause for the `<desc>` (§7.13.1: templated from the numbers
 * where no human wrote one — NN-03). Coarse, honest buckets; never false precision.
 */
export function scaleRelationPhrase(
  objectHeightMm: number,
  reference: Pick<ScaleReference, 'noun' | 'heightMm'>,
): string {
  const ratio = objectHeightMm / reference.heightMm;
  if (ratio >= 2.25) return `more than twice as tall as ${reference.noun}`;
  if (ratio >= 1.75) return `about twice as tall as ${reference.noun}`;
  if (ratio >= 1.2) return `taller than ${reference.noun}`;
  if (ratio >= 0.85) return `about as tall as ${reference.noun}`;
  if (ratio >= 0.6) return `a little shorter than ${reference.noun}`;
  if (ratio >= 0.35) return `about half as tall as ${reference.noun}`;
  return `a fraction of the height of ${reference.noun}`;
}

/** A measurement bar with perpendicular end ticks — tape-measure style, no arrowheads. */
function measureBar(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  tick: number,
): readonly string[] {
  if (y1 === y2) {
    // Horizontal bar with vertical ticks.
    return [
      `M${String(x1)},${String(y1)} L${String(x2)},${String(y2)}`,
      `M${String(x1)},${String(y1 - tick)} L${String(x1)},${String(y1 + tick)}`,
      `M${String(x2)},${String(y2 - tick)} L${String(x2)},${String(y2 + tick)}`,
    ];
  }
  // Vertical bar with horizontal ticks.
  return [
    `M${String(x1)},${String(y1)} L${String(x2)},${String(y2)}`,
    `M${String(x1 - tick)},${String(y1)} L${String(x1 + tick)},${String(y1)}`,
    `M${String(x2 - tick)},${String(y2)} L${String(x2 + tick)},${String(y2)}`,
  ];
}

export function ScaleDiagram({
  productTitle,
  dims,
  sizeClass,
  categorySlugs,
  idSuffix,
}: {
  readonly productTitle: string;
  readonly dims: DimensionsMm;
  readonly sizeClass: SizeClass;
  readonly categorySlugs: readonly string[];
  /** Unique per rendered diagram (the variant slug) — `<title>`/`<desc>` ids must not collide. */
  readonly idSuffix: string;
}) {
  const reference = REFERENCES[referenceFor(sizeClass, categorySlugs)];

  // ── The one shared mm coordinate space ────────────────────────────────────────────────
  const objectW = dims.w;
  const objectH = dims.h;
  const floorY = Math.max(objectH, reference.heightMm);
  const sceneW = objectW + reference.widthMm;
  const gap = Math.max(sceneW, floorY) * 0.14;
  // Text sized relative to the scene so the drawing reads at every physical size.
  const fontSize = Math.max(sceneW + gap, floorY) / 20;
  const tick = fontSize * 0.35;
  const laneLeft = fontSize * 3;
  const laneBottom = fontSize * 3.2;
  const pad = fontSize;

  const objectX = 0;
  const objectY = floorY - objectH;
  const referenceX = objectW + gap;
  const referenceY = floorY - reference.heightMm;

  const widthBar = measureBar(
    objectX,
    floorY + fontSize,
    objectX + objectW,
    floorY + fontSize,
    tick,
  );
  const heightBar = measureBar(-fontSize, objectY, -fontSize, floorY, tick);

  const titleId = `scale-title-${idSuffix}`;
  const descId = `scale-desc-${idSuffix}`;
  const viewBox = `${String(-laneLeft)} ${String(-pad)} ${String(laneLeft + sceneW + gap + pad)} ${String(pad + floorY + laneBottom)}`;

  return (
    <svg
      className="ui-scale-diagram"
      viewBox={viewBox}
      role="img"
      aria-labelledby={`${titleId} ${descId}`}
      data-testid="scale-diagram"
      data-reference={reference.slug}
      data-size-class={sizeClass}
    >
      <title id={titleId}>{`Scale drawing of ${productTitle}.`}</title>
      <desc id={descId}>
        {`This piece is ${mmToCm(dims.w)} cm wide and ${mmToCm(dims.h)} cm tall — ` +
          `${scaleRelationPhrase(objectH, reference)}.`}
      </desc>

      {/* The object, true proportions, line.strong, no fill (§7.13.1). */}
      <rect
        className="ui-scale-diagram__object"
        x={objectX}
        y={objectY}
        width={objectW}
        height={objectH}
        vectorEffect="non-scaling-stroke"
      />

      {/* The reference silhouette at true relative scale, line.hairline. */}
      <path
        className="ui-scale-diagram__reference"
        d={reference.path}
        transform={`translate(${String(referenceX)} ${String(referenceY)})`}
        vectorEffect="non-scaling-stroke"
      />

      {/* Dimension bars + labels — both units at the same coordinates; CSS shows one. */}
      {[...widthBar, ...heightBar].map((d) => (
        <path
          key={d}
          className="ui-scale-diagram__measure"
          d={d}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <text
        className="ui-scale-diagram__label u-cm"
        x={objectX + objectW / 2}
        y={floorY + fontSize * 2.2}
        fontSize={fontSize}
        textAnchor="middle"
      >
        {`${mmToCm(dims.w)} cm`}
      </text>
      <text
        className="ui-scale-diagram__label u-in"
        x={objectX + objectW / 2}
        y={floorY + fontSize * 2.2}
        fontSize={fontSize}
        textAnchor="middle"
      >
        {`${mmToInchFraction(dims.w)} in`}
      </text>
      <text
        className="ui-scale-diagram__label u-cm"
        x={-fontSize * 1.6}
        y={objectY + objectH / 2}
        fontSize={fontSize}
        textAnchor="middle"
        transform={`rotate(-90 ${String(-fontSize * 1.6)} ${String(objectY + objectH / 2)})`}
      >
        {`${mmToCm(dims.h)} cm`}
      </text>
      <text
        className="ui-scale-diagram__label u-in"
        x={-fontSize * 1.6}
        y={objectY + objectH / 2}
        fontSize={fontSize}
        textAnchor="middle"
        transform={`rotate(-90 ${String(-fontSize * 1.6)} ${String(objectY + objectH / 2)})`}
      >
        {`${mmToInchFraction(dims.h)} in`}
      </text>
      {/* The reference's caption — plain words, so the drawing explains itself. */}
      <text
        className="ui-scale-diagram__label"
        x={referenceX + reference.widthMm / 2}
        y={floorY + fontSize * 2.2}
        fontSize={fontSize}
        textAnchor="middle"
      >
        {reference.caption}
      </text>
    </svg>
  );
}
