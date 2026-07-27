/**
 * CommissionCTA — the quiet bespoke-work pointer (phase 13a §2.3; PRD §5.1.6 §8). The
 * phase file's §1.1 table names it as phase 11c's `/search` component, but search never
 * landed in this tree (repo-state jumps 10d → 12a), so this is the smallest version the
 * collection page needs, built where the table says it lives: `ui/`. Reuse it; never fork.
 *
 * In M1 (RELEASE-PLAN deviation D1) commissions do not exist as a flow, so this must NOT offer
 * one it cannot complete. The caller points `href` at the contact page (`contactHref`) — an
 * enquiry invitation, where the visitor can pick the "A commission" topic — never a dead
 * `/commissions/request` route. This component just renders the link it is given; no dialog,
 * no form, no JS.
 */
export function CommissionCTA({
  prompt,
  label,
  href,
}: {
  /** The one-line invitation above the link — omitted when null (the sold-archive tail). */
  readonly prompt?: string | null;
  readonly label: string;
  readonly href: string;
}) {
  return (
    <section className="flex flex-col items-start gap-3 border-t border-line-hairline pt-8">
      {prompt !== null && prompt !== undefined && (
        <p className="text-body-l text-ink-secondary">{prompt}</p>
      )}
      <a className="ui-link ui-link--standalone text-label" href={href}>
        {label}
      </a>
    </section>
  );
}
