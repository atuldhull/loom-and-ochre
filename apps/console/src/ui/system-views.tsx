import { ConsoleSystemPage } from './console-system-page';

/**
 * The four PAGE-ADM-30 system views (phase 34a §2.6). Each is a component so the `/403`, `/500`,
 * `/maintenance` routes AND the layout's own forbidden branch render the SAME words — copy that
 * lives twice is copy that drifts. Every one obeys PAGE-ADM-30: one `<h1>`, plain first-person
 * copy (what happened, what to do), a link back to Today, and NO stack trace, error code or
 * vendor name.
 */

/** `/403`, and what the `(console)` gate renders inline for a signed-in caller it cannot admit. */
export function ForbiddenView() {
  return (
    <ConsoleSystemPage title="This part of the Console is not open to you">
      <p>
        You are signed in, but you do not have access to this section right now. If that is a
        surprise, check you are signed in with the right account, or sign out and back in.
      </p>
    </ConsoleSystemPage>
  );
}

/** `/500` — the honest, first-person error page. No stack trace, ever (PAGE-ADM-30). */
export function ServerErrorView() {
  return (
    <ConsoleSystemPage title="Something went wrong on my side">
      <p>
        I hit a problem loading this and could not finish. Nothing you were doing has been lost.
        Please try again in a moment; if it keeps happening, come back a little later.
      </p>
    </ConsoleSystemPage>
  );
}

/**
 * `/maintenance` — what the STOREFRONT being down looks like from inside the Console. NFR-ADM-14:
 * the Console stays up in a maintenance window; this never locks Aarti out of it.
 */
export function MaintenanceView() {
  return (
    <ConsoleSystemPage title="The shop is paused for maintenance">
      <p>
        Customers cannot buy right now, so the storefront is showing a maintenance notice. The
        Console is still fully working — you can carry on here, and turn maintenance off in Settings
        whenever you are ready.
      </p>
    </ConsoleSystemPage>
  );
}

/**
 * The console `not-found`. Deliberately GENERIC — no brand, no "Console" wordmark — because the
 * `(console)` gate renders this via `notFound()` for a no-session caller, and SEC-236 says that
 * caller must not be told the Console is here. It still meets PAGE-ADM-30's shape (one `<h1>`,
 * first-person copy, a link back to Today); the residual nuance is that a rendered page is not
 * byte-identical to the frozen 404 the catch-all serves strangers, which is the accepted cost of
 * a real shell (flagged).
 */
export function ConsoleNotFoundView() {
  return (
    <ConsoleSystemPage title="I couldn't find that page">
      <p>There is nothing at this address. If you followed a link here, it may be out of date.</p>
    </ConsoleSystemPage>
  );
}
