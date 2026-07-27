import { TOY_SAFETY_FACTS_MISSING, type RateLimitBreachAudit } from '@repo/core';
import { env } from '@repo/env';

/**
 * The error-event seam (phase 10a §2.1). Sentry is phase 49's — no `@sentry/*` package
 * exists in this repo yet — so until then the event is one structured line in the server
 * log, and phase 49 re-points THIS function at `Sentry.captureMessage` without touching
 * any call site. Flagged in the 10a report.
 */
export function reportToySafetyFactsMissing(productId: string): void {
  // TSG-02 (the publish gate that makes the facts mandatory for `toys` leaves) is phase
  // 35's, so a toys-leaf Product can reach the render path with both facts null. A data
  // error, not a safe product: the caller renders NO warning, and this line is the report.
  console.error(`${TOY_SAFETY_FACTS_MISSING} productId=${productId}`);
}

/**
 * Phase 10D §2.4: a `priceMinor <= 0` is forbidden at the DB, the domain and the UI
 * (rule 11), so this line should be unreachable — if it ever fires, `core/seo` has already
 * omitted that Offer from the JSON-LD and the page renders on. Phase 49 re-points this at
 * Sentry without touching the call site.
 */
export function reportInvalidJsonLdPrice(productId: string, sku: string): void {
  console.error(`JSONLD_NON_POSITIVE_PRICE productId=${productId} sku=${sku}`);
}

/**
 * Phase 13b §2.3 / AC 11: a Postgres read for ONE homepage module threw. That module is
 * OMITTED and the rest of `/` renders 200 (a single failed band never 500s the homepage) —
 * this line is the report. Phase 49 re-points it at Sentry without touching the call site.
 */
export function reportHomeModuleFailure(moduleType: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`HOME_MODULE_FAILED moduleType=${moduleType} error=${detail}`);
}

/**
 * Phase 13b §2.1 / AC 3 (DM-10): a `HOME_MODULE` document carrying a price-shaped key was
 * DROPPED before it could reach the renderer — money and stock never come from the CMS. This
 * line is the report. Phase 49 re-points it at Sentry without touching the call site.
 */
export function reportHomeModuleDropped(reason: string, detail: string): void {
  console.error(`HOME_MODULE_DROPPED reason=${reason} detail=${detail}`);
}

/**
 * Phase 12D §2.5 / AC 8: the `returnWindowDays` `Setting` row is missing. That is an outage,
 * not a licence to guess — the caller OMITS the `MerchantReturnPolicy` JSON-LD (a number the
 * studio has not promised is worse than none) and this line is the report. Phase 49 re-points
 * it at Sentry without touching the call site.
 */
export function reportReturnWindowSettingMissing(): void {
  console.error('SETTING_MISSING key=returnWindowDays — MerchantReturnPolicy JSON-LD omitted');
}

/**
 * Phase 14d §2D / AC 7: the Postgres read behind `/studio`'s live grids threw. The grids and the
 * DB-derived numbers are OMITTED and the maker story still renders 200 (a failed commerce read
 * never takes the story down, canon §13.9) — this line is the report. Phase 49 re-points it at
 * Sentry without touching the call site.
 */
export function reportStudioGridFailure(error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`STUDIO_GRID_FAILED error=${detail}`);
}

/**
 * Phase 14e §2C: a rate-limit breach on a public form. §19.11.1 wants every breach logged, and
 * constraint 5 dictates exactly what may be in the line — the IP and a SHA-256 of the lowercased
 * email. NEVER the plaintext address, NEVER the message body, NEVER the name or the topic.
 *
 * The record arrives already in `AuditLog` SHAPE (`core/spam`'s `RateLimitBreachAudit`) but is
 * NOT inserted: `AuditLog.entityId` is `uuid NOT NULL` and a REFUSED enquiry has no entity to
 * name, and inventing an id would be a lie in an append-only ledger. Phase 38 — which owns the
 * enquiry inbox — decides whether refusals earn a row. Phase 49 re-points this at Sentry
 * without touching the call site.
 */
export function reportRateLimitBreach(record: RateLimitBreachAudit): void {
  console.error(`RATE_LIMIT_BREACH ${JSON.stringify(record)}`);
}

/**
 * Phase 14e §2C: Redis was unreachable and the Postgres counter took over. The limit is STILL
 * enforced (fail-closed), so this is a degradation, not an outage — but it is the signal that
 * the fast path is down, and it must not be silent. Phase 49 re-points it at Sentry.
 */
export function reportRateLimiterDegraded(detail: string): void {
  console.error(`RATE_LIMITER_DEGRADED detail=${detail}`);
}

/**
 * Phase 49B §2.2: an owner-alerting rate-limit breach (`WRITE_LIMITS[endpoint].onBreach.alerts` —
 * auth, coupon-enumeration, order-lookup or payment-intent, per SEC-23). It is a REPORT, not an
 * `AlertEvent` DB write: the `AlertEvent` writer is admin-origin `server-only` code the public
 * bundle must never import (SEC-201), and `AlertEvent.type` (canon §36) is a closed enum with no
 * member for these bursts yet — the same flagged gap as `reportCheckoutCspViolationP1`. Binding it
 * to a real `AlertEvent` is the owning origin's job once the M2 endpoint (coupons, payments, order
 * lookup, customer OTP) is built; in M1 no live route has `alerts: true`, so this never fires in
 * production. The detail NEVER carries an address, coupon or order number (constraints 4/5). */
export function reportRateLimitAlert(endpoint: string, detail: string): void {
  console.error(`RATE_LIMIT_ALERT endpoint=${endpoint} ${detail}`);
}

/**
 * Phase 14f AC 5: no trusted proxy resolved a client address, so every visitor is sharing the
 * one `UNKNOWN_IP` bucket and per-visitor rate limiting is NOT happening. Fired once per
 * process, on first use — never per request.
 *
 * LOCALLY THIS IS CORRECT AND EXPECTED: there is no proxy in front of `next start`, `'none'` is
 * the honest value, and the shared bucket's own wide window keeps the form usable. ON A DEPLOYED
 * ENVIRONMENT it means `TRUSTED_PROXY` does not describe the proxy that is really there, and the
 * deployment contract needs fixing. It is logged at all because the 14f defect survived by being
 * SILENT — a degraded limiter that says nothing is a limiter nobody discovers is off. It prints
 * the mode so the line names its own fix. Phase 49 re-points this at Sentry.
 */
export function reportUnknownIpBucket(detail: string): void {
  console.warn(`RATE_LIMIT_SHARED_BUCKET TRUSTED_PROXY=${env.TRUSTED_PROXY} detail=${detail}`);
}

/**
 * Phase 14e §2E: the enquiry acknowledgement did not go out. The message itself is already
 * committed, so this is a nuisance and never a lost enquiry (canon §13.9) — the visitor's
 * confirmation still renders. `reason` carries the transport's own words and never the
 * recipient's address. Phase 49 re-points it at Sentry.
 */
export function reportEnquiryAcknowledgementFailed(reason: string): void {
  console.error(`ENQUIRY_ACK_FAILED reason=${reason}`);
}

/**
 * RELEASE-PLAN D2: the notification to the STUDIO did not go out — and this one matters more
 * than the acknowledgement, because until phase 38 ships the owner's inbox this email is the
 * ONLY thing that puts an enquiry in front of a human. The `EnquiryMessage` row is committed
 * either way (the send is best-effort, outside the transaction, and never rolls it back), so
 * nothing is lost — but a silent failure here means a customer is waiting for a reply that
 * nobody knows to write. It is logged loudly for exactly that reason.
 *
 * `reason` carries the transport's own words. Never the sender's address, never the body.
 * Phase 49 re-points this at Sentry without touching the call site.
 */
export function reportEnquiryNotificationFailed(reason: string): void {
  console.error(`ENQUIRY_NOTIFICATION_FAILED reason=${reason}`);
}

/**
 * Phase 15d §2.3 item 4 (SEO-18): a `Redirect` CHAIN was found at read time. This should be
 * impossible — `createRedirect` collapses every chain in the same transaction (RD-2) — so a
 * chain in the table means a row got in by raw SQL or a migration, and SEO-18 calls that a
 * build failure. The request is still served, in one hop, to the terminus; this line is the
 * bug report. Phase 49 re-points it at Sentry without touching the call site.
 */
export function reportRedirectChainEscaped(fromPath: string, terminus: string, hops: number): void {
  console.error(`REDIRECT_CHAIN_ESCAPED from=${fromPath} terminus=${terminus} hops=${hops}`);
}

/**
 * Phase 15d §2.3 item 4: the stored rows form a CYCLE. `planRedirect` refuses to write one
 * (RD-3), so this is the same class of defect as the chain above and rather worse: every answer
 * we can give re-enters the cycle. We serve the first target ONCE and say so here, loudly,
 * because the fix is a human deleting a row. Phase 49 re-points this at Sentry.
 */
export function reportRedirectCycle(fromPath: string, servedTarget: string): void {
  console.error(`REDIRECT_CYCLE from=${fromPath} served=${servedTarget}`);
}

/**
 * Phase 15d §2.1: a stored `toPath` is not site-relative — `//evil.example`, a scheme, a
 * newline. The Zod boundary in `createRedirect` refuses these, so the row never met it. NOTHING
 * is served: an open redirect on the storefront's own domain is worth more to an attacker than
 * every other bug in this file put together. Phase 49 re-points this at Sentry.
 */
export function reportUnsafeRedirectTarget(fromPath: string, toPath: string): void {
  console.error(`REDIRECT_TARGET_UNSAFE from=${fromPath} toPath=${toPath} — not served`);
}

/**
 * Phase 15d §2.3: the proxy's own `Redirect` lookup threw — Postgres is unreachable, or the
 * query failed. The request is served WITHOUT a redirect rather than 500ing, because the proxy
 * runs in front of every crawlable path and a throw here takes down routes that are built to
 * survive a dead database (`/pages/*` and `/journal` render from the last-good cache; the 404
 * page needs no data at all). A visitor may miss a redirect; nobody gets an error page for it.
 * Phase 49 re-points this at Sentry without touching the call site.
 */
export function reportRedirectLookupFailed(pathname: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`REDIRECT_LOOKUP_FAILED pathname=${pathname} error=${detail}`);
}

/**
 * Phase 15d §2.4 (canon §13.9): the `not-found.tsx` backstop's own Postgres read threw. The 404
 * still renders — a dead cache must never turn a missing page into a 500 — but a visitor who
 * should have been redirected was not, and that is worth a line. Phase 49 re-points it at Sentry.
 */
export function reportRedirectBackstopFailed(pathname: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`REDIRECT_BACKSTOP_FAILED pathname=${pathname} error=${detail}`);
}

/**
 * Phase 49A §2.4 (PRD §19.6.3 "Reports are monitored, not collected" / §19.6.4 PCI-4 limb b): a
 * CSP or Trusted-Types violation reached the report endpoint. It is forwarded to the ONE error
 * collector — the same seam every function above uses, one structured line today and
 * `Sentry.captureMessage` when Sentry is wired (this phase family is "phase 49"). `detail` carries
 * the directive, the document URL and the blocked URL — never a cookie, never a body.
 */
export function reportCspViolation(detail: string): void {
  console.error(`CSP_VIOLATION ${detail}`);
}

/**
 * Phase 49A §2.4 (PRD §19.6.3: "A CSP violation on `/checkout/*` from a script origin we do not
 * recognise is a P1 alert, not a dashboard tile.").
 *
 * **CANON GAP, FLAGGED AND NOT RESOLVED HERE — the boring, reversible M1 handling.** The PRD wants
 * this raised as a P1 `AlertEvent`. It cannot be, without a canon amendment: `AlertEvent.type`
 * (canon §36) is a CLOSED enum of eight with no CSP member (AL-01: "no ninth, ever"), and the alert
 * WRITE path (`apps/console/src/server/alerts.ts`, `import 'server-only'`) is admin-origin code the
 * public bundle must never import (`SEC-201`). Adding a ninth `AlertType` is a Lead-PM decision, not
 * a builder's — exactly as five existing alert writers flag their own gaps. And in M1 there is no
 * `/checkout/*` route at all (RELEASE-PLAN D1, enquiry-only), so the condition is dormant.
 *
 * So the P1 is raised at the SEVERITY level through the same collector, tagged `severity=P1`, ready
 * for the M2 checkout phase to bind it to a real `AlertEvent` once the enum question is settled.
 */
export function reportCheckoutCspViolationP1(detail: string): void {
  console.error(`CSP_VIOLATION severity=P1 path=checkout ${detail}`);
}
