import type { ReactNode } from 'react';

/**
 * `PAGE-ADM-01`, first paint. Wordmark, one line, one button, and nothing else — no sign-up, no
 * "forgot password", no illustration, no marketing, no third-party script (`SEC-260`).
 *
 * It is a pure component taking the brand name as a prop so that the page's one interesting
 * property — that the brand comes from the environment and is never a literal (D3) — is
 * assertable in a unit test without booting Next.
 *
 * Phase 31c added the second step. When Google has already succeeded the Google button is gone —
 * pressing it again would start a second OIDC round trip for a session she already holds — and
 * the passkey step is rendered in its place. The two are never on screen together.
 */

/**
 * The route the button posts into. Phase 30e built it; the post is a real OIDC start.
 */
export const OIDC_START_PATH = '/api/admin/oidc/start';

/** Canon-locked label (`PAGE-ADM-01`, components table). Not "Sign in with Google". */
export const GOOGLE_BUTTON_LABEL = 'Continue with Google';

export function SignInView({
  brandName,
  googleDone = false,
  children,
}: {
  brandName: string;
  /** `factors.google === true` — step 1 is behind her and step 2 is what is left. */
  googleDone?: boolean;
  children?: ReactNode;
}) {
  return (
    <main className="signin">
      {/* The one <h1> on the page: the wordmark and PAGE-ADM-01's single line are the same
          sentence. D3 — the brand is env-driven and never hard-coded. */}
      <h1>{brandName} Studio Console.</h1>
      {googleDone ? (
        children
      ) : (
        <form method="post" action={OIDC_START_PATH}>
          <button type="submit" className="signin__button">
            {GOOGLE_BUTTON_LABEL}
          </button>
        </form>
      )}
    </main>
  );
}
