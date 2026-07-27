'use client';

import { useState } from 'react';

/**
 * The "copy the address" button (phase 14f §2B.4; PRD §5.1.24 section 4's [ASSUMPTION], honoured
 * in full: the email renders as TEXT with a copy button **and** as a `mailto:` link — both, never
 * one, because a bare `mailto:` opens a broken desktop client for a great many people).
 *
 * OURS, not a library. It is eleven lines of `navigator.clipboard`; a package for it would be a
 * third-party script on the public origin, which FLOW-12.7 and constraint 3 forbid outright.
 *
 * Accessibility: a real `<button type="button">` (FR-DS-046 — never a `<div onClick>`), reachable
 * and operable by keyboard, and the outcome is ANNOUNCED via a polite live region rather than
 * only changing colour. `navigator.clipboard` is absent on an insecure origin and in some older
 * browsers, so the failure is honest and actionable — "select it and copy" — never silent.
 */
export function CopyEmailButton({ email }: { readonly email: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  return (
    <p className="ui-contact-copy">
      <button
        type="button"
        className="ui-contact-copy__button"
        onClick={() => {
          void (async () => {
            try {
              await navigator.clipboard.writeText(email);
              setState('copied');
            } catch {
              // No clipboard permission, or an insecure origin. Say what to do instead.
              setState('failed');
            }
          })();
        }}
      >
        Copy the address
      </button>
      {/* Always in the DOM: a live region inserted at the moment it fills is not reliably
          announced. Empty until there is something true to say. */}
      <span role="status" aria-live="polite" className="ui-contact-copy__status">
        {state === 'copied' ? 'Copied.' : null}
        {state === 'failed' ? 'I could not copy it — select the address and copy it.' : null}
      </span>
    </p>
  );
}
