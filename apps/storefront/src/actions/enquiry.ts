'use server';

import type { EnquiryFormState } from '../lib/enquiry/form-state';
import { createEnquiry } from './enquiry-create';

/**
 * actions/enquiry — the `'use server'` boundary for `enquiry.create` (phase 14f §2A).
 *
 * THIS FILE IS A TRANSPORT, NOT A WRITE PATH. The write lives in `enquiry-create.ts`, behind
 * 14e's `mutation()` wrapper, and there is exactly one of it (D4 / SM-01). This module turns a
 * `FormData` into the raw submission that action expects and hands back the state the form
 * renders. `app/api/enquiry/route.ts` is the OTHER transport — it exists only because a server
 * action cannot set an HTTP status, and §2A requires a rate-limit breach to answer **429 with a
 * `Retry-After` header**. Both call the same function. Neither writes.
 *
 * **EXACTLY ONE EXPORT, AND IT IS AN ASYNC FUNCTION.** Two rules meet here. Everything a
 * `'use server'` module exports becomes a PUBLIC HTTP ENDPOINT, so the deps factory, the schema
 * and the production instance stay in the server-only module next door where a browser cannot
 * reach them. And Next REFUSES a `'use server'` file that exports anything but an async function
 * — a constant here 500s the action at runtime with `invalid-use-server-value`, which is why
 * `IDLE_ENQUIRY_STATE` and the state type live in `lib/enquiry/form-state.ts`. A type-only
 * import is erased at compile time and is not an export, so it is safe.
 *
 * The whole payload is FORGED until `enquiry.create` says otherwise (`_context.md` §6.3) — this
 * file validates nothing and trusts nothing; it only reads strings out of the form.
 */
export async function submitEnquiry(
  _previous: EnquiryFormState,
  formData: FormData,
): Promise<EnquiryFormState> {
  // Every entry, as a string. The honeypot's name ROTATES daily, so the action looks it up by
  // itself from the token — which is why the whole bag is handed over rather than six named
  // fields. A `File` entry (nobody can add one: there is no file input) is skipped, not coerced.
  const fields: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === 'string') fields[key] = value;
  }

  // It never throws: every failure is a STATE the form renders, because a thrown server action
  // becomes an error boundary and an error boundary loses the typed message (`AC-CONT-03`).
  return createEnquiry({ fields, formToken: fields['formToken'] ?? '' });
}
