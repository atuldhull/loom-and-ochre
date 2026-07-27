/**
 * ErrorState — the honest in-region failure block (phase 13a §2.6; the phase file's §1.1
 * table names it as phase 11c's, but search never landed in this tree — repo-state jumps
 * 10d → 12a — so this is the smallest version the collection page needs, built where the
 * table says it lives: `ui/`. The eventual search phase reuses it; do not fork a second.)
 *
 * The copy is the caller's — a named domain error mapped to plain first-person words, never
 * "an error occurred". Recovery is a REAL `<a>` to a real URL (usually the same page) — no
 * client state, no toast, no JS required. `role="status"` marks the region for AT; the
 * surrounding page (the editorial band, the header) stays up.
 */
export function ErrorState({
  message,
  retryHref,
  retryLabel = 'Try again',
}: {
  readonly message: string;
  readonly retryHref: string;
  readonly retryLabel?: string;
}) {
  return (
    <div role="status" className="flex flex-col items-start gap-4 py-16">
      <p className="text-body-l text-ink-secondary">{message}</p>
      <a className="ui-link ui-link--standalone text-label" href={retryHref}>
        {retryLabel}
      </a>
    </div>
  );
}
