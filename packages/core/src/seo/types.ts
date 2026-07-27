/**
 * core/seo/types — the JSON-LD value model (phase 10D). Pure data shapes: a graph is plain
 * JSON, built server-side and serialised into ONE `<script type="application/ld+json">`
 * per page (SD-A / SD-C). No `any` — a node is a closed recursive JSON value.
 */

export type JsonLdValue = string | number | boolean | JsonLdNode | readonly JsonLdValue[];

export type JsonLdNode = { readonly [property: string]: JsonLdValue };

/** SD-C: one `@graph` per page — a single script tag carrying every entity, cross-referenced by `@id`. */
export type JsonLdGraph = {
  readonly '@context': 'https://schema.org';
  readonly '@graph': readonly JsonLdNode[];
};

/**
 * The one sanctioned serialisation: `<` is escaped so no value can ever close the script
 * element early (a `</script>` inside a title would otherwise be markup injection).
 */
export function serializeJsonLd(graph: JsonLdGraph): string {
  return JSON.stringify(graph).replace(/</g, '\\u003c');
}
