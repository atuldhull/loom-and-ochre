import { createEnquiry } from '../../../actions/enquiry-create';
import {
  RATE_LIMITED_MESSAGE,
  TOKEN_EXPIRED_MESSAGE,
  TOKEN_INVALID_MESSAGE,
  UNAVAILABLE_MESSAGE,
} from '../../../lib/enquiry/copy';

/**
 * POST /api/enquiry — the HTTP transport for `enquiry.create` (phase 14f §2A).
 *
 * WHY THIS ROUTE EXISTS, AND WHY IT IS NOT A SECOND WRITE PATH. §2A requires a rate-limit
 * breach to answer **"HTTP 429 with a `Retry-After` header"**, and §5 AC 1 verifies it with a
 * loop of raw POSTs. A React server action CANNOT do that: it always answers 200 and its body
 * is an RSC payload, and Next reserves `POST` on a page segment for its own action protocol —
 * a page segment cannot also export a route handler. So the status codes live here.
 *
 * It calls **the same `createEnquiry`** the form's server action calls. It parses nothing,
 * validates nothing, writes nothing and knows nothing about the database: it is a mapping from
 * one `EnquiryOutcome` to one HTTP response. The single write path is still 14e's `mutation()`
 * wrapper, reached through `actions/enquiry-create.ts`, exactly once (D4 / SM-01). Flagged in
 * the 14f report.
 *
 * A SILENT DROP AND A SUCCESS ARE BYTE-IDENTICAL HERE TOO (§5 AC 2) — same 200, same body. A
 * bot that scripts this endpoint learns nothing from it that it could not learn from the form.
 *
 * No third-party anything: this route loads no SDK, no widget and no script (constraint 3).
 */
export const runtime = 'nodejs';

/** Accepts a urlencoded form post or a JSON body — the same fields either way. */
async function readFields(request: Request): Promise<Record<string, string>> {
  const contentType = request.headers.get('content-type') ?? '';
  const fields: Record<string, string> = {};

  if (contentType.includes('application/json')) {
    // A malformed body is not a crash: it becomes an empty submission, which fails the token
    // check and is refused like any other forgery.
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return fields;
    }
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
      for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
        if (typeof value === 'string') fields[key] = value;
      }
    }
    return fields;
  }

  const formData = await request.formData();
  for (const [key, value] of formData.entries()) {
    if (typeof value === 'string') fields[key] = value;
  }
  return fields;
}

export async function POST(request: Request): Promise<Response> {
  const fields = await readFields(request);
  const outcome = await createEnquiry({ fields, formToken: fields['formToken'] ?? '' });

  switch (outcome.status) {
    case 'SENT':
      // A genuine send AND a silent drop. Identical, deliberately.
      return Response.json({ status: 'sent' }, { status: 200 });

    case 'RATE_LIMITED':
      // §2A's honest copy, and the header a well-behaved client is entitled to (§5 AC 1).
      return Response.json(
        { status: 'rate_limited', message: RATE_LIMITED_MESSAGE },
        {
          status: 429,
          headers: { 'Retry-After': String(outcome.retryAfterSeconds) },
        },
      );

    case 'TOKEN_EXPIRED':
      return Response.json(
        { status: 'token_expired', message: TOKEN_EXPIRED_MESSAGE },
        { status: 400 },
      );

    case 'TOKEN_INVALID':
      return Response.json(
        { status: 'token_invalid', message: TOKEN_INVALID_MESSAGE },
        { status: 400 },
      );

    case 'UNAVAILABLE':
      // Redis AND Postgres are both down. The write is REFUSED, never waved through, and 503
      // is the honest code for "try again, this is us, not you".
      return Response.json(
        { status: 'unavailable', message: UNAVAILABLE_MESSAGE },
        { status: 503 },
      );

    case 'INVALID':
      return Response.json(
        { status: 'invalid', fieldErrors: outcome.fieldErrors },
        { status: 422 },
      );
  }
}
