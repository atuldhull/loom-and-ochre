/**
 * tokens.ts — the typed twin of `tokens.css`.
 *
 * canon §9 is the source of truth for every value here. This file exists so that tests and the
 * `/dev/tokens` gallery can *enumerate* the system, which a stylesheet cannot do.
 *
 * It is not a second source of truth. `tests/ui/tokens.parity.test.ts` asserts that this file and
 * `tokens.css` agree, name for name and value for value, in both directions. If you add a token
 * here, you have not added a token — you have broken the build, which is the intended outcome
 * (§13.14.1: adding a token is a canon change, not an author's decision).
 */

/** canon §9.1 — eighteen colours. That is the entire colour system. */
export const colorTokens = {
  'surface-page': '#faf7f2',
  'surface-raised': '#f2ebe1',
  'surface-sunken': '#e8dfd2',
  'ink-primary': '#1a1714',
  'ink-secondary': '#57504a',
  'ink-muted': '#6e6760',
  'ink-inverse': '#faf7f2',
  accent: '#a64b2a',
  'accent-hover': '#8c3a1e',
  'accent-wash': '#f6e9e2',
  'line-hairline': '#e0d7ca',
  'line-strong': '#8f8271',
  'status-success': '#2f6b4f',
  'status-warning': '#8a5a00',
  'status-danger': '#a4171b',
  'status-sold': '#57504a',
  'scrim-sold': 'rgba(26, 23, 20, 0.4)',
  'focus-ring': '#a64b2a',
} as const;

/** canon §9.2 — the two families. The values are the `next/font/local` variables the root layout
 *  binds; each already carries the verbatim FR-DS-010 stack including its size-adjusted fallback. */
export const fontTokens = {
  display: 'var(--font-fraunces)',
  text: 'var(--font-inter)',
} as const;

/** canon §9.2 — eleven scale steps, each shipped as five CSS properties. */
export const typeTokens = {
  'display-xl': {
    size: 'clamp(2.5rem, 5vw, 3.5rem)',
    line: '1.08',
    weight: '400',
    tracking: '-0.02em',
    family: 'var(--font-display)',
  },
  'display-l': {
    size: 'clamp(2rem, 4vw, 2.5rem)',
    line: '1.12',
    weight: '400',
    tracking: '-0.015em',
    family: 'var(--font-display)',
  },
  'heading-l': {
    size: '2rem',
    line: '1.2',
    weight: '500',
    tracking: '-0.01em',
    family: 'var(--font-display)',
  },
  'heading-m': {
    size: '1.5rem',
    line: '1.25',
    weight: '500',
    tracking: '0',
    family: 'var(--font-display)',
  },
  'heading-s': {
    size: '1.25rem',
    line: '1.3',
    weight: '600',
    tracking: '0',
    family: 'var(--font-text)',
  },
  'body-l': {
    size: '1.125rem',
    line: '1.65',
    weight: '400',
    tracking: '0',
    family: 'var(--font-text)',
  },
  'body-m': {
    size: '1rem',
    line: '1.6',
    weight: '400',
    tracking: '0',
    family: 'var(--font-text)',
  },
  'body-s': {
    size: '0.875rem',
    line: '1.55',
    weight: '400',
    tracking: '0',
    family: 'var(--font-text)',
  },
  label: {
    size: '0.875rem',
    line: '1.3',
    weight: '500',
    tracking: '0',
    family: 'var(--font-text)',
  },
  micro: {
    size: '0.75rem',
    line: '1.35',
    weight: '500',
    tracking: '0.08em',
    family: 'var(--font-text)',
  },
  price: {
    size: '1.25rem',
    line: '1.3',
    weight: '500',
    tracking: '0',
    family: 'var(--font-display)',
  },
} as const;

/** canon §9.3 — fifteen steps. If you count sixteen, you have invented one. */
export const spaceTokens = {
  '0': '0px',
  '0-5': '2px',
  '1': '4px',
  '2': '8px',
  '3': '12px',
  '4': '16px',
  '5': '20px',
  '6': '24px',
  '8': '32px',
  '10': '40px',
  '12': '48px',
  '16': '64px',
  '20': '80px',
  '24': '96px',
  '32': '128px',
} as const;

/** canon §9.4 */
export const radiusTokens = {
  none: '0px',
  xs: '2px',
  sm: '4px',
  md: '8px',
  pill: '999px',
} as const;

/** canon §9.4 */
export const elevationTokens = {
  '0': 'none',
  '1': '0 1px 2px rgba(26, 23, 20, 0.06)',
  '2': '0 4px 12px rgba(26, 23, 20, 0.08)',
  '3': '0 12px 32px rgba(26, 23, 20, 0.12)',
} as const;

/** canon §9.4 */
export const motionTokens = {
  fast: '120ms',
  base: '180ms',
  slow: '240ms',
  drawer: '280ms',
} as const;

/** canon §9.4 */
export const easeTokens = {
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  out: 'cubic-bezier(0, 0, 0.2, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
} as const;

/** canon §9.5 */
export const breakpointTokens = {
  sm: '480px',
  md: '768px',
  lg: '1024px',
  xl: '1280px',
  '2xl': '1536px',
} as const;

/** canon §9.5 */
export const containerTokens = {
  prose: '680px',
  content: '1280px',
  wide: '1536px',
  bleed: '100vw',
} as const;

/**
 * canon §9.5 — the two responsive scalars. Each is three values, not one. `base` is the `< md`
 * value that `:root` carries; the other two are redefined inside a media query in `tokens.css`,
 * which is the one place a media query may change a token's value.
 */
export const responsiveTokens = {
  gutter: { base: '16px', md: '20px', lg: '24px' },
  'page-padding': { base: '20px', md: '32px', lg: '48px' },
} as const;

export const tokens = {
  color: colorTokens,
  font: fontTokens,
  type: typeTokens,
  space: spaceTokens,
  radius: radiusTokens,
  elevation: elevationTokens,
  motion: motionTokens,
  ease: easeTokens,
  breakpoint: breakpointTokens,
  container: containerTokens,
  responsive: responsiveTokens,
} as const;

export type Tokens = typeof tokens;
export type ColorToken = keyof typeof colorTokens;
export type TypeToken = keyof typeof typeTokens;
export type SpaceToken = keyof typeof spaceTokens;
export type RadiusToken = keyof typeof radiusTokens;
export type ElevationToken = keyof typeof elevationTokens;
export type MotionToken = keyof typeof motionTokens;
export type EaseToken = keyof typeof easeTokens;

/**
 * The whole system, flattened to the exact custom-property names `tokens.css` declares on `:root`.
 * The parity test compares this map with the parsed stylesheet, both directions, no exceptions.
 * The responsive scalars contribute their **base** value, because that is what `:root` carries.
 */
export function tokenCssVariables(): Record<string, string> {
  const variables: Record<string, string> = {};

  for (const [name, value] of Object.entries(colorTokens)) {
    variables[`--color-${name}`] = value;
  }
  for (const [name, value] of Object.entries(fontTokens)) {
    variables[`--font-${name}`] = value;
  }
  for (const [name, step] of Object.entries(typeTokens)) {
    variables[`--type-${name}-size`] = step.size;
    variables[`--type-${name}-line`] = step.line;
    variables[`--type-${name}-weight`] = step.weight;
    variables[`--type-${name}-tracking`] = step.tracking;
    variables[`--type-${name}-family`] = step.family;
  }
  for (const [name, value] of Object.entries(spaceTokens)) {
    variables[`--space-${name}`] = value;
  }
  for (const [name, value] of Object.entries(radiusTokens)) {
    variables[`--radius-${name}`] = value;
  }
  for (const [name, value] of Object.entries(elevationTokens)) {
    variables[`--elevation-${name}`] = value;
  }
  for (const [name, value] of Object.entries(motionTokens)) {
    variables[`--motion-${name}`] = value;
  }
  for (const [name, value] of Object.entries(easeTokens)) {
    variables[`--ease-${name}`] = value;
  }
  for (const [name, value] of Object.entries(breakpointTokens)) {
    variables[`--bp-${name}`] = value;
  }
  for (const [name, value] of Object.entries(containerTokens)) {
    variables[`--container-${name}`] = value;
  }
  for (const [name, value] of Object.entries(responsiveTokens)) {
    variables[`--${name}`] = value.base;
  }

  return variables;
}
