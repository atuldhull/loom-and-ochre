import { MalformedHumanCodeError } from './errors';

/**
 * The pure human-code formatter (DM-03: a customer never sees a UUID; every customer-visible
 * identifier is a separate, human, prefixed code). Framework-free and DB-free — the sequence
 * value and the prefix are the caller's problem (db/human-codes.ts `nextHumanCode()` is the
 * only sanctioned producer; the prefix comes from the 'humanCodePrefix' Setting row, D3).
 *
 * Shapes, from canon DM-03 / §8.2:
 *   ORDER      LO-10042    (unpadded — the sequence starts at 10001, so it is always 5+ digits)
 *   PIECE      LO-P-0007
 *   COMMISSION LO-C-0031
 *   COA        LO-COA-0007
 *   EDITION    LO-E-0004
 */
export type HumanCodeKind = 'ORDER' | 'PIECE' | 'COMMISSION' | 'COA' | 'EDITION';

const KIND_INFIX: Record<Exclude<HumanCodeKind, 'ORDER'>, string> = {
  PIECE: 'P',
  COMMISSION: 'C',
  COA: 'COA',
  EDITION: 'E',
};

/** Left-pads to AT LEAST four digits and never truncates: 7 → '0007', 12345 → '12345'. */
function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

/**
 * This function never returns a malformed customer-facing code: a non-positive n, a
 * non-integer n (including anything past Number.MAX_SAFE_INTEGER, where integer arithmetic
 * silently lies) or an empty prefix throws MalformedHumanCodeError.
 */
export function formatHumanCode(prefix: string, kind: HumanCodeKind, n: number): string {
  if (typeof prefix !== 'string' || prefix.length === 0) {
    throw new MalformedHumanCodeError('the prefix is empty');
  }
  if (!Number.isSafeInteger(n)) {
    throw new MalformedHumanCodeError(`n must be a safe integer, got ${String(n)}`);
  }
  if (n <= 0) {
    throw new MalformedHumanCodeError(`n must be positive, got ${String(n)}`);
  }
  if (kind === 'ORDER') {
    return `${prefix}-${String(n)}`; // DM-03 prints the order number unpadded
  }
  return `${prefix}-${KIND_INFIX[kind]}-${pad4(n)}`;
}
