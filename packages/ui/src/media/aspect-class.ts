/**
 * Aspect ratio → class name, for layouts that follow each painting's real shape.
 *
 * The public site's CSP is `style-src 'self' 'nonce-…'` with NO 'unsafe-inline', so an inline
 * `style="--x: …"` attribute is silently dropped by the browser. Per-item shapes therefore travel
 * as CLASSES: `ui-ar-<n>` sets `--ar: n / 20` (0.50 … 2.00 in 0.05 steps) in styles.css.
 * A 0.05 step is at most a ~2% crop under `object-fit: cover` — invisible on a card.
 */
export const ASPECT_MIN = 0.5;
export const ASPECT_MAX = 2;

export function aspectClass(width: number, height: number, min = ASPECT_MIN, max = ASPECT_MAX): string {
  if (!(width > 0) || !(height > 0)) return 'ui-ar-16'; // 4:5, the placeholder's shape
  const ratio = Math.min(max, Math.max(min, width / height));
  return `ui-ar-${String(Math.round(ratio * 20))}`;
}
