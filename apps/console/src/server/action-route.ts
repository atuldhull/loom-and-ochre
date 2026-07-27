import { z } from 'zod';

import { AdminAuthError } from '../actions/admin-auth';
import { AdminRecoveryError } from '../actions/admin-recovery';
import {
  AdminActionDeniedError,
  ADMIN_DENIAL_STATUS,
  OPAQUE_DENIAL_CODE,
  adminActionRequest,
} from '../actions/_guard';

import { genericAdminNotFound } from './not-found-response';
import { adminSecurityHeaders } from './security-headers';

/**
 * The one shape every `/api/admin/*` ceremony endpoint has (phase 31c §2.2).
 *
 * There is no `mutation()` wrapper here — that is phase 32's — and this is NOT one. It does no
 * authorisation, reads no session and makes no decision: the action's first line is still a
 * direct `assertAdminAction(spec, request)` call, and this function only decides how the answer
 * is written down. Keeping that split is the point: an HTTP helper that could authorise anything
 * would be a second gate.
 *
 * **THREE OUTCOMES, and nothing else:**
 *
 * 1. **The gate refused** — or anything else we did not name — becomes the ONE generic 404, on
 *    the same timing floor as every other 404 on this origin (`SEC-204`, `SEC-236`). A stranger
 *    poking at an enumerable action id (`SEC-227`) learns nothing, not even that the endpoint
 *    exists.
 * 2. **A NAMED domain error** (`AdminAuthError`, `AdminRecoveryError`) becomes a 400 carrying its
 *    code. Only a caller the gate ALREADY let through can reach one, which is to say the owner at
 *    her own Console — so telling her "that passkey did not work" discloses nothing to anybody
 *    else, and refusing to tell her would leave a screen that cannot say what happened.
 * 3. **Success** becomes 200 with the action's JSON, plus the rotated cookie when a privilege
 *    changed.
 *
 * Every response carries the standard admin header set (`no-store`, `noindex`, `script-src
 * 'none'`, `frame-ancestors 'none'`) — a JSON body is still a response on this origin.
 */

export const ADMIN_ACTION_ERROR_STATUS = 400;

/** What the client sees for a named refusal. `retryAt` is present only when it is true. */
export type AdminActionErrorBody = {
  readonly error: string;
  readonly retryAt?: string;
};

function jsonHeaders(pathname: string): Record<string, string> {
  return {
    ...adminSecurityHeaders({ pathname, nonce: null }),
    'content-type': 'application/json; charset=utf-8',
  };
}

/**
 * Parses the body with Zod (`_context.md` §6 rule 12) and returns `null` when it is not what the
 * action's input type says it is — which the caller turns into the generic 404, exactly as a
 * denial does. **A payload that carried `{"acknowledged": true}` and nothing else fails here**,
 * because no schema in this build has a field for it (AC-S5).
 */
export async function parseJsonBody<T>(request: Request, schema: z.ZodType<T>): Promise<T | null> {
  const raw: unknown = await request.json().catch(() => null);
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export type AdminActionRouteResult = {
  /** The JSON body. `{}` when the action has nothing to say beyond "it worked". */
  readonly body: Readonly<Record<string, unknown>>;
  /** The rotated `__Host-admin_session` cookie, when this action changed a privilege. */
  readonly setCookie?: string;
};

/**
 * Runs one ceremony and writes the answer down. `handler` receives the four-field
 * `AdminActionRequest` the gate reads — never the raw `Request`, so nothing downstream can go
 * looking for a header the gate did not consider.
 */
export async function runAdminActionRoute(
  request: Request,
  pathname: string,
  handler: (
    actionRequest: ReturnType<typeof adminActionRequest>,
  ) => Promise<AdminActionRouteResult>,
): Promise<Response> {
  const startedAt = Date.now();

  let result: AdminActionRouteResult;
  try {
    result = await handler(adminActionRequest(request));
  } catch (error: unknown) {
    // ---- The gate's ACTIONABLE denials (phase 31d §2.4; `SEC-228`). --------------------------
    // `assertAdminAction` already decided what may be disclosed: a caller who is not FULLY
    // authenticated gets `ADMIN_ACTION_DENIED` and nothing else, and that stays the generic 404
    // below. A caller who IS — Google and passkey and active and setup complete — is the owner at
    // her own Console, and telling her "tap your passkey" or "you are in the cool-down until 3pm"
    // discloses nothing to anybody else. Without this branch `/settings/security` could not
    // prompt for the step-up the gate is asking for, which is why 31b built `denialBodyFor`.
    if (error instanceof AdminActionDeniedError && error.body.error !== OPAQUE_DENIAL_CODE) {
      return new Response(JSON.stringify(error.body), {
        status: ADMIN_DENIAL_STATUS,
        headers: jsonHeaders(pathname),
      });
    }

    if (error instanceof AdminAuthError || error instanceof AdminRecoveryError) {
      // Both named errors now carry an optional `retryAt` — 31c's assertion ceiling and 31d's
      // 24 h recovery lock — so the branch reads the field rather than the class.
      const body: AdminActionErrorBody =
        error.retryAt === null
          ? { error: error.code }
          : { error: error.code, retryAt: error.retryAt.toISOString() };

      return new Response(JSON.stringify(body), {
        status: ADMIN_ACTION_ERROR_STATUS,
        headers: jsonHeaders(pathname),
      });
    }

    // The gate's denial, a database that could not answer, a bug — one answer for all of them.
    // The generic 404 is the same bytes and the same timing floor as every other 404 here.
    return genericAdminNotFound(startedAt);
  }

  const headers = jsonHeaders(pathname);
  if (result.setCookie !== undefined) headers['set-cookie'] = result.setCookie;

  return new Response(JSON.stringify(result.body), { status: 200, headers });
}

/**
 * Every method that is not `POST`. A ceremony endpoint answers exactly one verb; everything else
 * is the generic 404, so the endpoint cannot be probed with a `GET` from an `<img>` tag either.
 */
export function ceremonyMethodNotFound(): Promise<Response> {
  const startedAt = Date.now();
  return Promise.resolve(genericAdminNotFound(startedAt));
}
