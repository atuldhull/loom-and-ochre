/**
 * WCAG 2.x relative luminance and contrast ratio.
 *
 * Computed, never quoted. PRD §13.1.2 prints a pair matrix; if we hard-coded those numbers into
 * the test, the test would assert that we can copy a table — not that the palette is legible.
 * `tests/ui/contrast.test.ts` derives every ratio from `tokens.ts` through this function, which is
 * why it can fail if someone changes a hex.
 *
 * Reference: WCAG 2.2, "relative luminance" and "contrast ratio" definitions.
 */

/** `#a64b2a` -> `[166, 75, 42]`. Accepts 3- and 6-digit hex. Throws on anything else, loudly. */
export function parseHex(hex: string): readonly [number, number, number] {
  const value = hex.trim().replace('#', '');

  const expanded =
    value.length === 3
      ? value
          .split('')
          .map((digit) => digit + digit)
          .join('')
      : value;

  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    throw new Error(`Not a hex colour: ${hex}`);
  }

  const red = Number.parseInt(expanded.slice(0, 2), 16);
  const green = Number.parseInt(expanded.slice(2, 4), 16);
  const blue = Number.parseInt(expanded.slice(4, 6), 16);

  return [red, green, blue];
}

function channelLuminance(channel8Bit: number): number {
  const channel = channel8Bit / 255;
  return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const [red, green, blue] = parseHex(hex);
  return (
    0.2126 * channelLuminance(red) +
    0.7152 * channelLuminance(green) +
    0.0722 * channelLuminance(blue)
  );
}

/** 1 (identical) to 21 (black on white). Order of arguments does not matter. */
export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const a = relativeLuminance(foregroundHex);
  const b = relativeLuminance(backgroundHex);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

/** `5.42` — two decimals, the way the PRD's tables read. */
export const formatRatio = (ratio: number): string => `${ratio.toFixed(2)}:1`;
