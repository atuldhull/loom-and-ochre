import type { ReactElement } from 'react';

/**
 * The placeholder motif (phase 15e §2.3) — the graphic that stands in for a photograph the owner
 * has not supplied yet.
 *
 * Why it is a *drawn* motif and not a flat grey box: until real photographs exist, the placeholder
 * IS what the prototype is judged on, and forty-three flat grey boxes read as forty-three errors.
 * So the empty state is designed: a quiet ornamental pattern in the page's own palette, varying
 * per piece so a grid of twelve tiles does not look like twelve copies of one tile.
 *
 * THE HARD LINE (phase 15e §2.3, and the standing instruction about the reference artist): nothing
 * here may be mistaken for an actual painting, and nothing here is presented as anyone's work.
 * These are non-representational geometric marks — arcs, hatching, dots, nested squares, chevrons,
 * warp lines. No figures, no folk-art vocabulary, no stock photography, no generated artwork,
 * nothing scraped. If a future change makes a motif look like a picture of something, it is wrong.
 *
 * Determinism: the variant is a pure function of the seed (a product id, a slug, a media id), so
 * the same piece keeps the same motif across reloads, sorts, screenshots and server restarts
 * (AC 1b). No clock, no randomness, no state.
 *
 * Colour: tokens only (canon §5 — a hard-coded hex fails review). The strokes are
 * `line.hairline` on `surface.sunken`, with one `accent.wash` band for warmth; all three are
 * deliberately low-contrast, because this is a surface, not a message.
 */

/** How many geometric families exist. Rotation and density multiply this to 48 variants. */
const MOTIF_FAMILIES = 6;

const ROTATIONS = [0, 90, 180, 270] as const;

/** The drawing canvas. `slice` crops it to whatever aspect the frame reserves. */
const VIEWBOX = 64;

/**
 * FNV-1a, 32-bit — a boring, stable, dependency-free string hash. It is used ONLY to pick a
 * decorative variant; it is not a checksum and nothing depends on its cryptographic strength.
 */
export function motifHash(seed: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    // The FNV prime, as 32-bit multiplication under Math.imul (no BigInt, no overflow surprise).
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export type MotifVariant = {
  readonly family: number;
  readonly rotation: number;
  readonly dense: boolean;
};

/** The variant this seed always resolves to. Pure: same seed in, same variant out, forever. */
export function motifVariant(seed: string): MotifVariant {
  const hash = motifHash(seed);
  return {
    family: hash % MOTIF_FAMILIES,
    rotation: ROTATIONS[(hash >>> 3) % ROTATIONS.length] ?? 0,
    dense: ((hash >>> 5) & 1) === 1,
  };
}

const HAIRLINE = 'var(--color-line-hairline)';
const WASH = 'var(--color-accent-wash)';
const SUNKEN = 'var(--color-surface-sunken)';

function range(count: number): readonly number[] {
  return Array.from({ length: count }, (_, index) => index);
}

/** Concentric quarter-arcs sweeping from one corner. */
function arcs(step: number): ReactElement {
  return (
    <g>
      {range(5).map((index) => (
        <circle key={index} cx={0} cy={VIEWBOX} r={step * (index + 1)} />
      ))}
    </g>
  );
}

/** Diagonal hatching — a weave, the most textile of the geometric marks. */
function weave(step: number, dense: boolean): ReactElement {
  const lines = range(Math.ceil((VIEWBOX * 2) / step));
  return (
    <g>
      {lines.map((index) => {
        const offset = index * step - VIEWBOX;
        return (
          <line key={`a${String(index)}`} x1={offset} y1={0} x2={offset + VIEWBOX} y2={VIEWBOX} />
        );
      })}
      {dense &&
        lines.map((index) => {
          const offset = index * step - VIEWBOX;
          return (
            <line key={`b${String(index)}`} x1={offset} y1={VIEWBOX} x2={offset + VIEWBOX} y2={0} />
          );
        })}
    </g>
  );
}

/** A dot grid. */
function dots(step: number): ReactElement {
  const count = Math.ceil(VIEWBOX / step) + 1;
  return (
    <g fill={HAIRLINE} stroke="none">
      {range(count).map((row) =>
        range(count).map((column) => (
          <circle
            key={`${String(row)}-${String(column)}`}
            cx={column * step}
            cy={row * step}
            r={step / 6}
          />
        )),
      )}
    </g>
  );
}

/** Nested squares around the centre. */
function nested(step: number): ReactElement {
  return (
    <g>
      {range(4).map((index) => {
        const size = step * (index + 1) * 1.5;
        return (
          <rect
            key={index}
            x={VIEWBOX / 2 - size / 2}
            y={VIEWBOX / 2 - size / 2}
            width={size}
            height={size}
          />
        );
      })}
    </g>
  );
}

/** Chevron rows. */
function chevron(step: number): ReactElement {
  const rows = Math.ceil(VIEWBOX / step) + 1;
  return (
    <g>
      {range(rows).map((row) => (
        <polyline
          key={row}
          points={range(5)
            .map((point) => {
              const x = (point * VIEWBOX) / 4;
              const y = row * step + (point % 2 === 0 ? 0 : step / 2);
              return `${String(x)},${String(y)}`;
            })
            .join(' ')}
        />
      ))}
    </g>
  );
}

/** Vertical warp threads. */
function warp(step: number): ReactElement {
  const count = Math.ceil(VIEWBOX / step) + 1;
  return (
    <g>
      {range(count).map((index) => (
        <line key={index} x1={index * step} y1={0} x2={index * step} y2={VIEWBOX} />
      ))}
    </g>
  );
}

function familyMarks(family: number, step: number, dense: boolean): ReactElement {
  switch (family) {
    case 0:
      return arcs(step);
    case 1:
      return weave(step, dense);
    case 2:
      return dots(step);
    case 3:
      return nested(step);
    case 4:
      return chevron(step);
    default:
      return warp(step);
  }
}

export type PlaceholderMotifProps = {
  /** Product id, slug or media id — anything stable for this slot. */
  readonly seed: string;
  readonly className?: string;
};

/**
 * The motif itself. It is `aria-hidden` and `focusable="false"`: it carries no information — the
 * alt text of the image it stands in for lives in the `alt` attribute, and a decorative pattern
 * must never be announced (canon §6 rule 5's sibling: decorative ⇒ out of the a11y tree).
 */
export function PlaceholderMotif({ seed, className }: PlaceholderMotifProps) {
  const { family, rotation, dense } = motifVariant(seed);
  const step = dense ? 8 : 12;
  const washOffset = (motifHash(seed) % 3) * 12;

  return (
    <svg
      className={className ?? 'ui-image-frame__motif'}
      viewBox={`0 0 ${String(VIEWBOX)} ${String(VIEWBOX)}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
      data-motif-family={String(family)}
    >
      <rect width={VIEWBOX} height={VIEWBOX} fill={SUNKEN} stroke="none" />
      <g transform={`rotate(${String(rotation)} ${String(VIEWBOX / 2)} ${String(VIEWBOX / 2)})`}>
        {/* One quiet wash band, under the marks — warmth, not a shape anyone reads. */}
        <rect x={0} y={washOffset} width={VIEWBOX} height={VIEWBOX / 3} fill={WASH} stroke="none" />
        <g fill="none" stroke={HAIRLINE} strokeWidth={dense ? 1 : 1.5} strokeLinecap="square">
          {familyMarks(family, step, dense)}
        </g>
      </g>
    </svg>
  );
}
