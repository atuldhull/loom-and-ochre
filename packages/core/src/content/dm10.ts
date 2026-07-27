/**
 * core/content/dm10 — the CMS-data trust boundary (phase 12B §2.2, canon DM-10, §6 rule 12).
 *
 * Phase 12A's gate (`scripts/assert-dm-10.ts`) guards the *schema* — no document type may
 * DEFINE a commercial field. This guards the *data*. A dataset can be edited by hand, by a
 * script, or through a compromised token, so a document that reaches us at render time is a
 * trust boundary, not a friend (rule 12). If any key anywhere in the document tree is
 * price-shaped, the document is rejected and treated as an outage — never rendered.
 *
 * Pure and framework-free: the Sanity mapper (adapter) wires this into its Zod boundary, and
 * `tests/content/mapper.test.ts` exercises it. One list, one place.
 */

/**
 * The banned pattern, character-for-character the same token list as phase 12A's
 * `scripts/dm-10-gate.ts` BANNED regex — the SCHEMA gate and this DATA guard must ban the same
 * vocabulary or the boundary has a hole exactly where 12B is supposed to close one. The phase
 * names `price, priceMinor, amount, currency, quantity, stock, availability`; we match the same
 * word-stems plus the neighbouring commercial and authorisation vocabulary DM-10 forbids, so a
 * hand-added `costMinor`, `discountPct`, `orderId` or `customerEmail` is caught too, not only
 * the literal seven. The schema gate stops a document type DEFINING such a field; this stops a
 * document CARRYING one anyway — added by hand, by a script, or through a compromised token.
 */
const COMMERCIAL_KEY =
  /price|amount|minor|cost|currency|stock|quantity|inventory|availab|sku|customer|order|payment|refund|discount|coupon|permission|role|capability/i;

/**
 * The one homonym exception, a closed list, identical to the schema gate's: `order` and
 * `moduleOrder` are SEQUENCE positions (HOME_MODULE.order, COLLECTION_EDITORIAL.moduleOrder),
 * never the Order entity. Nothing else is ever exempt — `orderId`/`orderNumber` still fail.
 */
const SEQUENCE_FIELDS = new Set(['order', 'moduleOrder']);

/** True when a single object key is price-shaped and therefore forbidden in editorial data. */
export function isCommercialKey(key: string): boolean {
  return !SEQUENCE_FIELDS.has(key) && COMMERCIAL_KEY.test(key);
}

/**
 * Walk a parsed JSON value (the raw Sanity document) and return the dotted path of every
 * commercial key found, at any depth, inside objects and arrays. Empty array ⇒ the boundary
 * holds. System keys (`_id`, `_type`, `_key`, `_rev`, …) never match the pattern, so the
 * document envelope passes untouched.
 */
export function findCommercialKeys(value: unknown, path = '$'): string[] {
  const out: string[] = [];
  walk(value, path, out);
  return out;
}

function walk(value: unknown, path: string, out: string[]): void {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      walk(value[i], `${path}[${i}]`, out);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const childPath = `${path}.${key}`;
      if (isCommercialKey(key)) out.push(childPath);
      walk(child, childPath, out);
    }
  }
}
