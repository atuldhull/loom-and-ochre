/**
 * lib/enquiry/form-state — the WIRE SHAPE `enquiry.create` returns, and the form's initial state.
 *
 * WHY THIS IS ITS OWN MODULE, AND NOT PART OF EITHER SIDE. A `'use server'` file may export
 * **only async functions** — Next refuses to build one that exports a constant, and at runtime
 * it 500s the action with `invalid-use-server-value`. (Found by driving the real form: the API
 * route was fine throughout, and only the server-action transport broke, so nothing but an
 * end-to-end submission would have caught it.) So `IDLE_ENQUIRY_STATE` cannot live beside
 * `submitEnquiry`.
 *
 * It cannot live in `actions/enquiry-create.ts` either: that module is `server-only`, and the
 * client form needs this value at runtime.
 *
 * So the dependency points the boring way round — this module is client-safe and owns the shape;
 * the server module IMPORTS it and produces it. Nothing here touches the database, the limiter,
 * a secret or a vendor SDK, and nothing here is a trust boundary: it is a type and a constant.
 */

/**
 * The outcome of one submission.
 *
 * `SENT` is returned for a genuine success AND for a silent drop (a filled honeypot, or a
 * submission under 1.5 s). They are byte-identical BY DESIGN — nothing the bot can observe
 * distinguishes them (§19.11.2, §5 AC 2). Do not add a field that would.
 */
export type EnquiryOutcome =
  | {
      readonly status: 'SENT';
      /** Echoed in the confirmation: "Aarti will reply to {email}". */
      readonly email: string;
      /** Echoed back below the confirmation, verbatim (§5.1.24). Never linkified (§19.6.2). */
      readonly messageText: string;
    }
  | { readonly status: 'RATE_LIMITED'; readonly retryAfterSeconds: number }
  | { readonly status: 'TOKEN_EXPIRED' }
  | { readonly status: 'TOKEN_INVALID' }
  | { readonly status: 'UNAVAILABLE' }
  | { readonly status: 'INVALID'; readonly fieldErrors: Readonly<Record<string, string>> };

/** The `useActionState` shape. `idle` is what the form renders before anything is submitted. */
export type EnquiryFormState = { readonly status: 'idle' } | EnquiryOutcome;

export const IDLE_ENQUIRY_STATE: EnquiryFormState = { status: 'idle' };
