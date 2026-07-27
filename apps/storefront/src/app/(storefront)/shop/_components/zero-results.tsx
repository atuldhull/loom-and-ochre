import { contactHref } from '@repo/ui';
import Link from 'next/link';

import type { ZeroResultsView } from '../_lib/zero-results-view';

/**
 * The zero-results recovery block (phase 7E §2.8; PRD §6.4.4 + FLOW-02.6/02.7, FR-SRCH-005) —
 * a zero-result combination is NORMAL in a shop of one-of-one objects: never "Oops!", never a
 * sad-box illustration, never "browse our bestsellers", and the user's filters are NEVER
 * auto-cleared.
 *
 * All six elements, in order: the restated filters, the named blocker, the relaxation ladder
 * with TRUE server-computed counts (ascending — the smallest widening first), one-tap removal
 * + clear-all, the waitlist CTA and the commission CTA.
 *
 * The recovery "Or:" CTA is a single enquiry link to the contact page (RELEASE-PLAN deviation
 * D1): M1 is enquiry-only, and there is no waitlist (phase 41) and no commission intake (phase
 * 43) to point at. There is no piece here — a zero-result is a filter combination, not an object
 * — so the link carries no `?ref`, and the contact page's own WhatsApp handoff is one hop away.
 */
export function ZeroResults({ view }: { readonly view: ZeroResultsView }) {
  const ctaClass =
    'inline-flex min-h-11 items-center rounded-sm border border-line-strong px-4 text-label text-ink-primary hover:bg-accent-wash';
  return (
    <section className="flex max-w-prose flex-col gap-4 py-10" data-slot="zero-results">
      <h2 className="font-display text-heading-l">Nothing matches that combination.</h2>

      <p className="text-body-m text-ink-secondary">
        You asked for: <span className="text-ink-primary">{view.restated.join(' · ')}</span>
      </p>

      {view.blocker !== null && <p className="text-body-m">{view.blocker.sentence}</p>}

      {view.options.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-body-m">Remove one filter and there are pieces to see:</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {view.options.map((option) => (
              <li key={option.param}>
                <Link
                  prefetch={false}
                  href={option.href}
                  className="ui-link ui-link--standalone inline-flex min-h-8 items-center text-body-m"
                >
                  {option.label} → {option.count} {option.count === 1 ? 'piece' : 'pieces'}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        {view.blocker !== null && (
          <Link prefetch={false} href={view.blocker.removeHref} className={ctaClass}>
            {view.blocker.removeLabel}
          </Link>
        )}
        <Link prefetch={false} href={view.clearAllHref} className={ctaClass}>
          Clear all filters
        </Link>
      </div>

      <p className="text-body-m text-ink-secondary">Or:</p>
      <div className="flex flex-wrap gap-3">
        <Link prefetch={false} href={contactHref(null)} className={ctaClass}>
          Tell me what you&apos;re looking for
        </Link>
      </div>
    </section>
  );
}
