import { AllocationError } from './errors';
import { money } from './money';
import type { Money } from './money';

/**
 * Largest-remainder allocation — the ONLY rounding primitive in this phase, and the reason
 * a future invoice's lines always sum to its total (R2: parts sum EXACTLY to the whole).
 *
 * The contract (Phase 3 §2.4, locked):
 * - base_i = (total.minor * w_i) / sumW with bigint TRUNCATING division;
 *   remainder = total.minor − Σ base_i.
 * - The remainder is distributed one minor unit at a time (+1n if positive, −1n if negative)
 *   to the indices with the LARGEST (total.minor * w_i) mod sumW, ties broken by lowest
 *   index. Deterministic, order-stable, no Math.round, no float.
 * - Σ parts === total.minor ALWAYS — including negative totals, a 0n total, and a
 *   1-minor-unit total across 3 weights.
 *
 * One pass over the sorted parts suffices: with truncating division the remainder's
 * magnitude is strictly less than the number of weights (each truncation discards less
 * than one unit), so every remainder unit finds a distinct part.
 */
export function allocate(total: Money, weights: readonly bigint[]): Money[] {
  if (weights.length === 0) {
    throw new AllocationError('weights is empty.');
  }

  let sumW = 0n;
  for (const w of weights) {
    if (w < 0n) throw new AllocationError(`weight ${w.toString()} is negative.`);
    sumW += w;
  }
  if (sumW === 0n) {
    throw new AllocationError('weights sum to zero.');
  }

  const parts = weights.map((w, index) => {
    const scaled = total.minor * w;
    return { index, base: scaled / sumW, fraction: scaled % sumW };
  });

  let remainder = total.minor;
  for (const part of parts) remainder -= part.base;

  if (remainder !== 0n) {
    const step = remainder > 0n ? 1n : -1n;
    // Largest fraction first; ties broken by LOWEST index. Stable and deterministic.
    // The sorted copy holds references to the same part objects, so adjusting `base`
    // here is visible in the original order below.
    const byFraction = [...parts].sort((a, b) => {
      if (a.fraction === b.fraction) return a.index - b.index;
      return a.fraction > b.fraction ? -1 : 1;
    });
    for (const part of byFraction) {
      if (remainder === 0n) break;
      part.base += step;
      remainder -= step;
    }
  }

  return parts.map((part) => money(part.base, total.currency));
}
