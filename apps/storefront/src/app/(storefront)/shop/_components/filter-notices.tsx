import type { DropReason } from '@repo/core';

import { noticeLines } from '../_lib/facet-view';

/**
 * The quiet notice lines (phase 7E §2.9; FLOW-02 A4/A5) — `ink.secondary`, above the chips,
 * on a 200 response. No toast, no `color.status.danger`, no error page: a dropped filter is
 * housekeeping, not a failure. Driven entirely by the `dropped: DropReason[]` that
 * `parseFacets` already returns (7D renders-instead-of-redirecting exactly so this evidence
 * survives).
 */
export function FilterNotices({ dropped }: { readonly dropped: readonly DropReason[] }) {
  const lines = noticeLines(dropped);
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {lines.map((line) => (
        <p key={line} className="text-body-s text-ink-secondary">
          {line}
        </p>
      ))}
    </div>
  );
}
