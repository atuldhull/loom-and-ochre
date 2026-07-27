/**
 * The Story Behind This Piece (phase 10a §2.2; PRD §7.11 / §7-local FR-PDP-017). The HTML
 * arrives ALREADY SANITISED by `core/catalog`'s `sanitizeStoryHtml` at the call site —
 * this component renders, it does not trust. Blank ⇒ the WHOLE block is absent: no
 * heading, no placeholder, no "coming soon" (§7.11's empty state — a missing story is
 * worse than no story only if we announce it).
 */
export function StoryModule({ storyHtml }: { readonly storyHtml: string | null }) {
  if (storyHtml === null || storyHtml.trim() === '') return null;
  return (
    <section className="ui-story" data-testid="story-module" aria-labelledby="story-heading">
      <h2 id="story-heading" className="m-0 font-display text-heading-l">
        The story behind this piece
      </h2>
      <div
        className="ui-story__body text-body-l text-ink-primary"
        // §7.11: sanitised server-side before render (core/catalog/story-html.ts) — the
        // only writer today is the seed; the Console write path (later) sanitises on write.
        dangerouslySetInnerHTML={{ __html: storyHtml }}
      />
    </section>
  );
}
