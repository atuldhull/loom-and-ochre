/**
 * The DM-10 boundary — the pure gate logic (phase 12A §2.2).
 *
 * DM-10: Sanity holds words. Never a price, a stock level, an availability type, a
 * customer, an order or a permission. (canon §7.x DM-10, canon §8.2 #40)
 *
 * This module is pure and side-effect free so the runnable entry (`assert-dm-10.ts`) and
 * the test (`tests/sanity/dm-10-boundary.test.ts`) share ONE walker and ONE banned list.
 */

export const BANNED =
  /price|amount|minor|cost|currency|stock|quantity|inventory|availab|sku|customer|order|payment|refund|discount|coupon|permission|role|capability/i;

/**
 * The ONE homonym exception, and it is a closed list. `order` here means SEQUENCE POSITION
 * (HOME_MODULE.order, COLLECTION_EDITORIAL.moduleOrder — both locked by phase 13), never
 * the Order entity. Nothing is ever added to this set without a canon change. It stays two
 * names: `orderId` / `orderNumber` / `orderStatus` / `orders` must all still FAIL.
 */
export const SEQUENCE_FIELDS = new Set(['order', 'moduleOrder']);

export const isBanned = (fieldName: string, fieldType: string): boolean =>
  !SEQUENCE_FIELDS.has(fieldName) && (BANNED.test(fieldName) || BANNED.test(fieldType));

/**
 * The structural shape the walker reads out of a Sanity schema definition. A node may be a
 * document type, an object type, a field or an array member; any of them may carry nested
 * `fields` (objects) or `of` (arrays / Portable Text). We read only these four keys.
 */
interface SchemaNode {
  readonly name?: string;
  readonly type?: string;
  readonly fields?: readonly SchemaNode[];
  readonly of?: readonly SchemaNode[];
}

const walk = (node: SchemaNode, path: string, out: string[]): void => {
  // Object fields: `{ name, type, fields?, of? }`.
  if (node.fields) {
    for (const field of node.fields) {
      const fieldPath = `${path}.${field.name ?? '(unnamed)'}`;
      if (isBanned(field.name ?? '', field.type ?? '')) out.push(fieldPath);
      // Recurse — a banned field nested three levels down is still a DM-10 breach.
      walk(field, fieldPath, out);
    }
  }
  // Array members / Portable Text blocks: `{ type }` references or inline `{ type, fields }`.
  if (node.of) {
    for (const member of node.of) {
      const memberPath = `${path}[].${member.name ?? member.type ?? '(unnamed)'}`;
      if (isBanned(member.name ?? '', member.type ?? '')) out.push(memberPath);
      walk(member, memberPath, out);
    }
  }
};

/**
 * Walk every exported schema type recursively and return the dotted `type.field` path of
 * every field whose name or type trips the banned pattern. Empty array ⇒ the boundary holds.
 */
export const collectBannedPaths = (types: readonly unknown[]): string[] => {
  const out: string[] = [];
  for (const type of types) {
    const node = type as SchemaNode;
    walk(node, node.name ?? '(unnamed)', out);
  }
  return out;
};
