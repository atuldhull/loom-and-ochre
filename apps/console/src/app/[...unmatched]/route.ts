import { genericAdminNotFound } from '../../server/not-found-response';

/**
 * THE CATCH-ALL. Every path this app does not explicitly define lands here and gets the one
 * generic 404 (`SEC-204`, `SEC-236`).
 *
 * The static segments — `/`, `/signin`, `/robots.txt` — still win over this catch-all. Every
 * other path arrives here: `/products`, `/orders`, `/api/admin/*`, `/signin/anything`, and
 * — `SEC-207`, the converse of `SEC-201` — **`/checkout` and `/cart`**. The admin origin has no
 * checkout, and that is a property of what exists in this build, not of a disabled handler.
 *
 * `/api/admin/oidc/start` lands here too. `/signin`'s button posts to it and gets this 404;
 * that is the correct, expected outcome of phase 30a. Phase 30e builds the route behind it.
 *
 * `startedAt` is captured on the FIRST LINE of every handler, so `SEC-237`'s floor covers the
 * whole request rather than whatever is left after the work.
 */
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function HEAD(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function POST(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function PUT(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function PATCH(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function DELETE(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}
