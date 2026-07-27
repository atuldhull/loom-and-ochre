/**
 * The browser half of every ceremony (phase 31c §2.3, §2.4).
 *
 * It is a plain module, imported only by `'use client'` components, and it does exactly two
 * things: it POSTs JSON to one of the six endpoints, and it reports what came back. **It makes
 * no security decision.** Every refusal in this file is a refusal the SERVER already made;
 * hiding a button is not security (`_context.md` §6 rule 3) and neither is this file.
 *
 * `credentials: 'same-origin'` so the `__Host-` cookie rides along, and the browser sets the
 * `Origin` header itself on a `fetch` — which is CSRF defence 1 of AC-S7, checked server-side
 * before the cookie is even read.
 */

/** What an endpoint answered. A `code` only ever comes from a caller the gate already allowed. */
export type CeremonyResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: string; readonly retryAt: Date | null }
  /**
   * The generic 404. It means "the gate refused, or there is no session" and it is deliberately
   * indistinguishable from "no such route" (`SEC-236`). The only honest thing a screen can do
   * with it is reload, which lands her back at `/signin`.
   */
  | { readonly ok: false; readonly code: 'SESSION_GONE'; readonly retryAt: null };

const NOT_FOUND = 404;

export async function postCeremony<T>(
  path: string,
  body: Readonly<Record<string, unknown>> = {},
): Promise<CeremonyResult<T>> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (response.status === NOT_FOUND) {
    return { ok: false, code: 'SESSION_GONE', retryAt: null };
  }

  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const error =
      typeof payload === 'object' && payload !== null && 'error' in payload
        ? String(payload.error)
        : 'UNKNOWN';
    const retryRaw =
      typeof payload === 'object' && payload !== null && 'retryAt' in payload
        ? payload.retryAt
        : null;
    const retryAt = typeof retryRaw === 'string' ? new Date(retryRaw) : null;
    return { ok: false, code: error, retryAt };
  }

  return { ok: true, data: payload as T };
}

/**
 * WebAuthn's own cancellation. The browser throws `NotAllowedError` both when the owner presses
 * "cancel" and when the ceremony times out, and neither is a failure worth alarming language:
 * *"You cancelled. Nothing was saved."*
 */
export function isCeremonyCancellation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'NotAllowedError'
  );
}
