import { sql } from 'drizzle-orm';

import { consoleDatabase } from '../../../server/database';
import { lockLinkTransaction } from '../../../server/lock-studio';
import { verifyLockLinkToken } from '../../../server/lock-link';

/**
 * `GET|POST /api/lock` — the ONE credential-bearing alert link (phase 33g; PRD §24.5.7 `SEC-241`/
 * `SEC-243`, X-24-01). *Aarti taps "Lock the studio" from a midnight alert — no session, no laptop.*
 *
 * **The GET is a PAGE that writes NOTHING.** Mail clients, spam filters and link scanners prefetch
 * every GET in an email; a GET that locked would mean Gmail's scanner locks her studio before she
 * reads the sentence. So GET only renders — no `Setting`, no burn, no audit row, no session touched.
 *
 * **The POST is the only writer, and it works with NO SESSION** (`SEC-243`, the one place a token
 * acts without one) and **with JavaScript OFF** (a real `<form method="post">`). It verifies the
 * token, burns it in **Postgres** (`AlertEvent.lockTokenUsedAt`) and locks — all in ONE transaction,
 * through the SAME `lockStudioCore` the Console uses (no parallel write path, D4). The burn is in
 * Postgres, never Redis: a cache outage must never stop her locking the studio (fail-OPEN — the
 * opposite of 33b's fail-closed nonce; the three-way rule).
 *
 * The token IS the credential: single-use, expiring, bound to its `alertEventId`, constant-time
 * verified, and **never logged** (standing brief §4). `Cache-Control: no-store` on both verbs.
 */

export const dynamic = 'force-dynamic';

const FOCUS_RING = '#A64B2A';

function htmlResponse(status: number, title: string, bodyHtml: string): Response {
  // Self-contained: no external script, font, style or image — this page carries a credential and
  // must load nothing from anywhere (standing brief §4; no tracking pixel on the admin origin).
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 2rem 1.25rem; line-height: 1.5; max-width: 34rem; }
  h1 { font-size: 1.4rem; margin: 0 0 0.75rem; }
  p { margin: 0 0 1rem; }
  form { margin: 1.5rem 0 0; }
  button { font: inherit; font-weight: 600; min-height: 44px; min-width: 44px; padding: 0.75rem 1.5rem; border: 2px solid ${FOCUS_RING}; border-radius: 8px; background: ${FOCUS_RING}; color: #fff; cursor: pointer; }
  button:focus-visible { outline: 3px solid ${FOCUS_RING}; outline-offset: 3px; }
  .muted { color: #6b6b6b; font-size: 0.95rem; }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
  return new Response(page, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

/** The alert summary shown on the GET page — read-only, honest, no PII beyond what the row holds. */
function summaryLine(type: string, createdAt: Date): string {
  const when = createdAt.toISOString();
  return `Something happened on your studio (${escapeHtml(type)}, ${escapeHtml(when)}).`;
}

// ── GET: the safe page. Writes NOTHING. ──────────────────────────────────────────────────────────

export async function GET(request: Request): Promise<Response> {
  const token = new URL(request.url).searchParams.get('token') ?? '';
  const verified = verifyLockLinkToken(token);

  if (!verified.ok) {
    return htmlResponse(
      200,
      'This lock link has expired',
      `<h1>This link has expired.</h1>
       <p>Sign in and lock the studio from the Console instead.</p>`,
    );
  }

  // A read-only lookup for the summary — no write of any kind (AC 1).
  let summary = 'Something happened on your studio.';
  try {
    const found = await consoleDatabase.db.execute(
      sql`SELECT "type", "createdAt" FROM "AlertEvent" WHERE "id" = ${verified.alertEventId} LIMIT 1`,
    );
    const row = (found.rows as unknown as readonly { type: string; createdAt: string | Date }[])[0];
    if (row !== undefined) {
      summary = summaryLine(row.type, row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt));
    }
  } catch {
    // A read hiccup must not stop her seeing the button — the POST re-verifies anyway.
  }

  return htmlResponse(
    200,
    'Lock the studio',
    `<h1>Lock the studio?</h1>
     <p>${summary}</p>
     <p>Locking freezes every change in the Console and Studio. <strong>It does not close your shop — customers can still buy.</strong> You can unlock it later by signing in.</p>
     <form method="post" action="/api/lock">
       <input type="hidden" name="token" value="${escapeHtml(token)}">
       <button type="submit">Lock the studio</button>
     </form>`,
  );
}

// ── POST: the only writer. Session-less. ─────────────────────────────────────────────────────────

export async function POST(request: Request): Promise<Response> {
  const form = await request.formData().catch(() => null);
  const token = typeof form?.get('token') === 'string' ? (form.get('token') as string) : '';
  const verified = verifyLockLinkToken(token);

  if (!verified.ok) {
    return htmlResponse(
      200,
      'This lock link is no longer valid',
      `<h1>This link is no longer valid.</h1>
       <p>Sign in and lock the studio from the Console instead.</p>`,
    );
  }

  const alertEventId = verified.alertEventId;
  const at = new Date();
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
  const userAgent = request.headers.get('user-agent');

  const outcome = await consoleDatabase.dbUnpooled.transaction((tx) =>
    lockLinkTransaction(tx, { alertEventId, at, ip, userAgent }),
  );

  if (outcome === 'INVALID' || outcome === 'SPENT') {
    return htmlResponse(
      200,
      'This lock link is no longer valid',
      `<h1>This link is no longer valid.</h1>
       <p>Sign in and lock the studio from the Console instead.</p>`,
    );
  }

  // LOCKED or ALREADY_LOCKED — both are the reassuring success page.
  return htmlResponse(
    200,
    'The studio is locked',
    `<h1>The studio is locked.</h1>
     <p>Nothing can be changed in the Console or Studio until you unlock it. <strong>Your shop is still open — customers can still buy.</strong></p>
     <p class="muted">Sign in to the Console to unlock it.</p>`,
  );
}
