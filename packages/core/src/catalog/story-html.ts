/**
 * core/catalog/story-html — the server-side sanitiser `Product.storyHtml` passes through
 * before render (phase 10a §2.2; PRD §7.11 Sanitisation, OWASP A05: no script, no iframe,
 * no inline styles, no event handlers).
 *
 * Deliberately allowlist-only and attribute-free: the story is prose (§7.11 — paragraphs,
 * emphasis), and the only writer today is the seed. The Console write path (a later phase)
 * sanitises on WRITE with the same function; render-side is defence in depth. Any tag not
 * in the allowlist is stripped whole — including its attributes — so there is no attribute
 * surface to escape through. Text content is passed through untouched (it is already HTML
 * text; the seed writes entities where it needs them).
 */

/** Bare structural prose tags only. No attributes are ever preserved. */
const ALLOWED_TAGS = new Set(['p', 'em', 'strong', 'br', 'blockquote']);

/** Matches any tag; the replacer keeps only allowlisted OPEN/CLOSE forms, attribute-free. */
const TAG_PATTERN = /<[^>]*>/g;
const BARE_TAG_PATTERN = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)\s*(\/?)>$/;

export function sanitizeStoryHtml(html: string | null): string | null {
  if (html === null) return null;
  const sanitized = html
    .replace(TAG_PATTERN, (tag) => {
      const match = BARE_TAG_PATTERN.exec(tag);
      if (match === null) return ''; // carries attributes or is malformed — stripped whole
      const name = (match[2] ?? '').toLowerCase();
      if (!ALLOWED_TAGS.has(name)) return '';
      return `<${match[1] ?? ''}${name}${(match[3] ?? '') === '/' ? ' /' : ''}>`;
    })
    .trim();
  // Blank after sanitising ⇒ the story block is ABSENT (§7.11 empty state) — strip the
  // tags themselves to see whether any prose survives.
  const textOnly = sanitized.replace(TAG_PATTERN, '').trim();
  return textOnly === '' ? null : sanitized;
}
