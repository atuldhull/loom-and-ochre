'use client';

import { useEffect, useState } from 'react';

/**
 * The ONE share control on a Journal Post (phase 14b §2, §15.28 "Sharing") — and the ONLY client
 * component on the route (keep it tiny; it is the whole of the route's initial JS budget above
 * React). In the flow at the end of the post, NOT a sticky rail, NOT a scroll-depth prompt, and
 * NEVER a third-party widget — there is no third-party JS on this route (PERF-201, §4 constraint 3).
 *
 * "Copy link" is ALWAYS present (it works everywhere and needs no permission). The native "Share…"
 * button appears only where the Web Share API exists — feature-detected AFTER mount so the server and
 * first client render agree (no hydration mismatch). Both are real `<button>`s: keyboard-complete,
 * ≥ 24×24 px, visible focus ring from the design system. The "copied" acknowledgement is announced
 * in a polite live region for assistive tech.
 */
export function ShareControl({ url, title }: { readonly url: string; readonly title: string }) {
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCanNativeShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  }, []);

  async function nativeShare(): Promise<void> {
    try {
      await navigator.share({ title, url });
    } catch {
      // The user dismissed the sheet, or the share was blocked — not an error worth surfacing.
    }
  }

  async function copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 2500);
    } catch {
      // Clipboard blocked (insecure context, denied permission): "Copy link" stays, no false success.
    }
  }

  return (
    <div className="ui-journal-post__share">
      <span className="ui-journal-post__share-label text-micro text-ink-muted">
        Share this post
      </span>
      <div className="ui-journal-post__share-actions">
        {canNativeShare && (
          <button
            type="button"
            className="ui-journal-post__share-button text-label"
            onClick={() => void nativeShare()}
          >
            Share&#8230;
          </button>
        )}
        <button
          type="button"
          className="ui-journal-post__share-button text-label"
          onClick={() => void copyLink()}
        >
          {copied ? 'Link copied' : 'Copy link'}
        </button>
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? 'Link copied to the clipboard' : ''}
      </span>
    </div>
  );
}
