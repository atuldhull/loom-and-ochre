/**
 * core/seo/jsonld-requirements — the CI check's contract (phase 10D §2.6). A plain data
 * table of what §17.11.3 marks Required PLUS what SEO-009 makes mandatory for
 * merchant-listing eligibility, and the small total validator `pnpm check:structured-data`
 * runs against every parsed `ld+json` payload. NOT a schema.org validator library — it
 * checks exactly the properties we promise, and the negative rules that would cost us the
 * listing (a fabricated rating, an AggregateOffer, a second ProductGroup, a dangling @id).
 *
 * Phase 42 adds `Review`/`aggregateRating` to the same graph: when it does, it removes
 * `aggregateRating` from `FORBIDDEN_PROPERTIES` deliberately — nothing else needs a rewrite.
 */

export const JSONLD_REQUIREMENTS = {
  Product: {
    // SEO-009 (§7.31): the merchant-listing identity set — on EVERY Product node,
    // including every `hasVariant` entry.
    required: ['@type', 'name', 'image', 'sku', 'brand.name', 'offers'],
  },
  Offer: {
    required: ['price', 'priceCurrency', 'availability', 'url', 'itemCondition'],
  },
  ProductGroup: {
    required: ['@type', 'name', 'productGroupID', 'hasVariant'],
  },
} as const;

/** SD-E / NN-10: nothing we cannot show. Phase 42 removes `aggregateRating` deliberately. */
export const FORBIDDEN_PROPERTIES = ['aggregateRating', 'review'] as const;
export const FORBIDDEN_TYPES = ['AggregateOffer', 'AggregateRating', 'Review'] as const;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** `"8400.00"` → true; `"0.00"`, `"-1.00"`, `"8,400"`, `8400` → false. No float in the check. */
function isPositiveDecimalString(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  if (!/^\d+(\.\d+)?$/.test(value)) return false;
  return /[1-9]/.test(value);
}

function typeOf(node: JsonObject): string | null {
  const type = node['@type'];
  return typeof type === 'string' ? type : null;
}

/**
 * Validates every `application/ld+json` payload extracted from ONE page. Returns a list of
 * human-readable errors — empty means the page passes. Total: no input shape throws.
 */
export function validateJsonLdGraph(documents: readonly unknown[]): string[] {
  const errors: string[] = [];

  // SD-C: one `<script type="application/ld+json">` per page, one `@graph` inside it.
  if (documents.length !== 1) {
    errors.push(
      `SD-C: expected exactly one ld+json script per page, found ${String(documents.length)}`,
    );
  }

  const nodes: JsonObject[] = [];
  documents.forEach((document, index) => {
    if (!isObject(document)) {
      errors.push(`document ${String(index)}: not a JSON object`);
      return;
    }
    if (document['@context'] !== 'https://schema.org') {
      errors.push(`document ${String(index)}: @context is not https://schema.org`);
    }
    const graph = document['@graph'];
    if (!Array.isArray(graph) || graph.length === 0) {
      errors.push(`document ${String(index)}: no @graph array (SD-C: one @graph per page)`);
      return;
    }
    for (const node of graph) {
      if (isObject(node)) nodes.push(node);
      else errors.push(`document ${String(index)}: @graph entry is not an object`);
    }
  });

  // ── The Product / ProductGroup shape (§2.3: exactly one of the two, never both) ──────────
  const productNodes = nodes.filter((node) => typeOf(node) === 'Product');
  const groupNodes = nodes.filter((node) => typeOf(node) === 'ProductGroup');

  if (groupNodes.length > 1) {
    errors.push(`exactly one ProductGroup allowed, found ${String(groupNodes.length)}`);
  }
  if (groupNodes.length > 0 && productNodes.length > 0) {
    errors.push(
      'a standalone parent Product node must not accompany a ProductGroup (duplicate entity)',
    );
  }
  if (groupNodes.length === 0 && productNodes.length === 0) {
    errors.push('no Product or ProductGroup node found');
  }
  if (productNodes.length > 1) {
    errors.push(`expected one Product node, found ${String(productNodes.length)}`);
  }

  for (const product of productNodes) {
    validateProductNode(product, 'Product', errors);
  }
  for (const group of groupNodes) {
    validateGroupNode(group, errors);
  }

  // ── The negative rules — anywhere in any document ────────────────────────────────────────
  for (const [index, document] of documents.entries()) {
    walk(document, `document ${String(index)}`, errors);
  }

  // ── Dangling @id: every reference-only {"@id": …} resolves in the same @graph ────────────
  const definedIds = new Set<string>();
  for (const node of nodes) {
    if (isNonEmptyString(node['@id']) && Object.keys(node).length > 1) {
      definedIds.add(node['@id']);
    }
  }
  collectIdReferences(nodes, definedIds, errors);

  return errors;
}

function validateProductNode(node: JsonObject, path: string, errors: string[]): void {
  if (!isNonEmptyString(node['name'])) errors.push(`${path}: missing name`);
  const image = node['image'];
  const imageOk =
    Array.isArray(image) && image.length >= 1 && image.every((entry) => isNonEmptyString(entry));
  if (!imageOk) errors.push(`${path}: image must be an array of >= 1 URLs (SEO-009)`);
  if (!isNonEmptyString(node['sku'])) errors.push(`${path}: missing sku (our only identifier)`);
  const brand = node['brand'];
  if (!isObject(brand) || !isNonEmptyString(brand['name'])) {
    errors.push(`${path}: missing brand.name (SEO-009)`);
  }
  const offers = node['offers'];
  if (!isObject(offers)) {
    errors.push(`${path}: missing offers`);
    return;
  }
  validateOfferNode(offers, `${path}.offers`, errors);
}

function validateOfferNode(offer: JsonObject, path: string, errors: string[]): void {
  if (!isPositiveDecimalString(offer['price'])) {
    errors.push(`${path}: price must be a decimal string > 0 (SEO-009)`);
  }
  const currency = offer['priceCurrency'];
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
    errors.push(`${path}: priceCurrency must be an ISO-4217 code`);
  }
  const availability = offer['availability'];
  if (typeof availability !== 'string' || !availability.startsWith('https://schema.org/')) {
    errors.push(`${path}: availability must be a schema.org URL`);
  }
  if (!isNonEmptyString(offer['url'])) errors.push(`${path}: missing url`);
  if (!isNonEmptyString(offer['itemCondition'])) errors.push(`${path}: missing itemCondition`);
}

function validateGroupNode(group: JsonObject, errors: string[]): void {
  if (!isNonEmptyString(group['name'])) errors.push('ProductGroup: missing name');
  if (!isNonEmptyString(group['productGroupID']))
    errors.push('ProductGroup: missing productGroupID');
  // SEO-016 / SEO-26: the group's url is the bare canonical, never a `?variant=` URL.
  const url = group['url'];
  if (typeof url === 'string' && url.includes('?variant=')) {
    errors.push('ProductGroup: url must be the bare canonical, never a ?variant= URL (SEO-26)');
  }
  const hasVariant = group['hasVariant'];
  if (!Array.isArray(hasVariant) || hasVariant.length < 2) {
    errors.push('ProductGroup: hasVariant must carry >= 2 variant Product nodes');
    return;
  }
  hasVariant.forEach((variant, index) => {
    if (!isObject(variant)) {
      errors.push(`ProductGroup.hasVariant[${String(index)}]: not an object`);
      return;
    }
    // Every hasVariant entry is a full merchant-listing Product with its OWN sku and Offer.
    validateProductNode(variant, `ProductGroup.hasVariant[${String(index)}]`, errors);
  });
}

/** The deep negative scan: forbidden properties and forbidden @types, wherever they hide. */
function walk(value: unknown, path: string, errors: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      walk(entry, `${path}[${String(index)}]`, errors);
    });
    return;
  }
  if (!isObject(value)) return;
  const type = typeOf(value);
  if (type !== null && (FORBIDDEN_TYPES as readonly string[]).includes(type)) {
    errors.push(`${path}: forbidden @type ${type} (SD-E / SEO-013 — phase 42 owns ratings)`);
  }
  for (const [key, entry] of Object.entries(value)) {
    if ((FORBIDDEN_PROPERTIES as readonly string[]).includes(key)) {
      errors.push(`${path}: forbidden property ${key} (SD-E — nothing we cannot show)`);
    }
    walk(entry, `${path}.${key}`, errors);
  }
}

/** A reference is an object whose ONLY key is `@id`; each must resolve to a defined node. */
function collectIdReferences(value: unknown, definedIds: Set<string>, errors: string[]): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectIdReferences(entry, definedIds, errors);
    return;
  }
  if (!isObject(value)) return;
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0] === '@id') {
    const id = value['@id'];
    if (!isNonEmptyString(id) || !definedIds.has(id)) {
      errors.push(`dangling @id reference: ${String(id)} is not defined in the same @graph`);
    }
    return;
  }
  for (const entry of Object.values(value)) collectIdReferences(entry, definedIds, errors);
}
