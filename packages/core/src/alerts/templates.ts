import { formatMoney } from '../money';
import type { Money } from '../money';

import type { AlertType } from './types';

/**
 * core/alerts/templates — the EIGHT alert messages Aarti actually receives, as PURE renderers
 * (phase 33e; canon §7.18.1, ADM-136, SEC-241, SEC-250).
 *
 * **PLAIN TEXT, deliberately, and this is a "disk wins" ruling.** The 33e prompt asks for React
 * Email HTML templates + `emails/*` + a shared layout + design tokens — but NONE of that exists on
 * disk: `core/email` (phase 14e) is PLAIN-TEXT ONLY by design ("no markdown, no HTML, no
 * auto-linked anchors", §19.6.2), the Resend adapter posts `text` with no `html` key, and a React
 * Email component set is explicitly PHASE 27's to own. Building it here would add a large dependency
 * the codebase deliberately refused and duplicate phase 27. So the alerts render as plain text, one
 * `{ subject, text }` per type — which is also the plain-text FALLBACK the ACs ask for, and needs
 * no design tokens because plain text has no colour.
 *
 * PURE: no env, no clock, no vendor. The admin base URL is INJECTED, so the module builds links
 * without reading `process.env`. Money is formatted once, here, via `core/money` — never a float.
 *
 * **SEC-241: the ONLY link that may ever carry a credential is the lock link, and 33g mints its
 * token — not this module.** Every other link (Undo, Restore, Open-the-order, Sign-out-everywhere,
 * the security screen) is a PLAIN deep link that still demands the session and the guard on arrival.
 * Here the lock link is rendered to the lock screen path with NO token (33g is unbuilt); a test
 * greps every rendered message and asserts no link carries a token parameter.
 */

/** The device string the alert names (`SEC-250` — "which machine"). Composed upstream from ua/ip. */
export type AlertDevice = string;

/** The per-type view model — the ENRICHED data a renderer needs, composed at dispatch from the
 * ids-only `payloadJson` by joining `AuditLog` (before/after, device) + `Session` (33e's composer).
 * Money arrives as `Money`; the renderer formats it. */
export type AlertView =
  | {
      readonly type: 'PRICE_CHANGE';
      /** `DONE` (the change happened) or the forged-confirmation refusal. */
      readonly outcome: 'DONE' | 'REFUSED_FORGED_CONFIRMATION';
      readonly productLabel: string;
      readonly oldPrice: Money;
      readonly newPrice: Money;
      /** From `core/pricing` — rendered verbatim, NEVER recomputed here (SEC-250 / AC-3). */
      readonly deltaSentence: string;
      readonly actor: string;
      readonly surface: 'CONSOLE' | 'STUDIO';
      readonly device: AlertDevice;
      /** The row the one-tap Undo reverses. */
      readonly auditId: string;
    }
  | { readonly type: 'DELETION'; readonly entityLabel: string; readonly actor: string; readonly device: AlertDevice; readonly auditId: string }
  | { readonly type: 'REFUND'; readonly orderLabel: string; readonly amount: Money; readonly actor: string; readonly orderId: string }
  | { readonly type: 'NEW_DEVICE_SIGNIN'; readonly device: AlertDevice; readonly when: string }
  | { readonly type: 'PAYOUT_DRIFT'; readonly summary: string }
  | { readonly type: 'FAILED_ADMIN_LOGIN_BURST'; readonly attempts: number; readonly device: AlertDevice }
  | { readonly type: 'RECOVERY_CODE_USED'; readonly device: AlertDevice; readonly when: string }
  | {
      readonly type: 'KILL_SWITCH_USED';
      /** `SEC-250` alerts on the kill switch USED and RELEASED — a release nobody hears about is
       * how a stolen studio stays stolen. The enum stays closed at eight; this is an outcome. */
      readonly outcome: 'LOCKED' | 'RELEASED';
      readonly actor: string;
      readonly when: string;
      readonly device: AlertDevice;
    };

export type RenderedAlert = { readonly subject: string; readonly text: string };

/**
 * The one credential-bearing link (SEC-241). The tokenless fallback path here is the slot; 33g's
 * `renderAlertEmail` swaps in the real tokenised URL when it has one (minted at delivery, bound to
 * the `alertEventId`). Every OTHER link stays tokenless, forever.
 */
function lockLink(adminBaseUrl: string): string {
  return `${adminBaseUrl}/security/lock`;
}

/** The `Wasn't you?` line every alert carries (ADM-136 / SEC-241). */
function lockLine(adminBaseUrl: string): string {
  return `Wasn't you? Lock the studio: ${lockLink(adminBaseUrl)}`;
}

/** Assemble a plain-text body: the lines, then a blank line, then the lock line. Always last. */
function body(lines: readonly string[], adminBaseUrl: string): string {
  return [...lines, '', lockLine(adminBaseUrl)].join('\n');
}

/**
 * Render one alert to `{ subject, text }`. Injected `adminBaseUrl` (e.g. `https://console…`) so the
 * module stays pure. Every message is first-person, plain, and carries its reversal/deep link plus
 * the lock line — except `REFUND`, which offers only "Open the order" because the money has moved.
 *
 * **Phase 33g:** `lockUrl` is the ONE credential-bearing link (SEC-241), minted at delivery bound to
 * this alert's id. When present, it replaces the tokenless lock slot — and NOTHING else: a test over
 * all eight templates asserts only the lock line ever carries a token. When absent (the dev sink, a
 * spec), the slot stays tokenless. The swap uses a function replacer so a `$` in the URL is literal.
 */
export function renderAlertEmail(view: AlertView, adminBaseUrl: string, lockUrl?: string): RenderedAlert {
  const rendered = renderAlertBody(view, adminBaseUrl);
  if (lockUrl === undefined) return rendered;
  return { subject: rendered.subject, text: rendered.text.replace(lockLink(adminBaseUrl), () => lockUrl) };
}

function renderAlertBody(view: AlertView, adminBaseUrl: string): RenderedAlert {
  switch (view.type) {
    case 'PRICE_CHANGE': {
      if (view.outcome === 'REFUSED_FORGED_CONFIRMATION') {
        return {
          subject: 'A price change was refused',
          text: body(
            [
              `Someone tried to change the price of ${view.productLabel} with a confirmation I couldn't trust, so I refused it. Nothing changed.`,
              `It came from ${view.device} (${view.surface === 'CONSOLE' ? 'the Console' : 'the Studio'}).`,
              `If this was you, start the change again from the current price.`,
            ],
            adminBaseUrl,
          ),
        };
      }
      return {
        subject: `Price changed: ${view.productLabel}`,
        text: body(
          [
            `${view.productLabel}: ${formatMoney(view.oldPrice)} → ${formatMoney(view.newPrice)}.`,
            view.deltaSentence,
            `Changed by ${view.actor} from ${view.device} (${view.surface === 'CONSOLE' ? 'the Console' : 'the Studio'}).`,
            `Didn't mean to? Undo it in one tap: ${adminBaseUrl}/audit/${view.auditId}/undo`,
          ],
          adminBaseUrl,
        ),
      };
    }

    case 'DELETION':
      return {
        subject: `Removed: ${view.entityLabel}`,
        text: body(
          [
            `${view.actor} removed ${view.entityLabel}, from ${view.device}.`,
            `Restore it: ${adminBaseUrl}/audit/${view.auditId}/undo`,
          ],
          adminBaseUrl,
        ),
      };

    case 'REFUND':
      // The money has moved — there is NO undo, only a way in to look (ADM-136's exception).
      return {
        subject: `Refund issued: ${view.orderLabel}`,
        text: body(
          [
            `${view.actor} refunded ${formatMoney(view.amount)} on ${view.orderLabel}.`,
            `Open the order: ${adminBaseUrl}/orders/${view.orderId}`,
          ],
          adminBaseUrl,
        ),
      };

    case 'NEW_DEVICE_SIGNIN':
      return {
        subject: 'A new device signed in',
        text: body(
          [
            `Your studio was signed into from a device I hadn't seen before: ${view.device}, ${view.when}.`,
            `If that wasn't you, sign out everywhere: ${adminBaseUrl}/security/sessions`,
          ],
          adminBaseUrl,
        ),
      };

    case 'PAYOUT_DRIFT':
      return {
        subject: 'A payout does not match',
        text: body(
          [
            `A payout did not reconcile: ${view.summary}.`,
            `Take a look: ${adminBaseUrl}/finance/reconciliation`,
          ],
          adminBaseUrl,
        ),
      };

    case 'FAILED_ADMIN_LOGIN_BURST':
      return {
        subject: 'Several failed sign-ins',
        text: body(
          [
            `There were ${view.attempts} failed sign-in attempts on your studio, from ${view.device}.`,
            `Review it: ${adminBaseUrl}/security`,
          ],
          adminBaseUrl,
        ),
      };

    case 'RECOVERY_CODE_USED':
      return {
        subject: 'A recovery code was used',
        text: body(
          [
            `A recovery code was used to get into your studio, from ${view.device}, ${view.when}.`,
            `If that wasn't you, act now: ${adminBaseUrl}/security`,
          ],
          adminBaseUrl,
        ),
      };

    case 'KILL_SWITCH_USED':
      return {
        subject: view.outcome === 'LOCKED' ? 'The studio was locked' : 'The studio was unlocked',
        text: body(
          [
            view.outcome === 'LOCKED'
              ? `Your studio was LOCKED by ${view.actor} from ${view.device}, ${view.when}.`
              : `Your studio was UNLOCKED by ${view.actor} from ${view.device}, ${view.when}.`,
            `It does not close your shop — customers can still buy. It just stops anyone changing anything, including you.`,
            `Review it: ${adminBaseUrl}/security`,
          ],
          adminBaseUrl,
        ),
      };
  }
}

/** The reversal-link kinds, exported so a spec can assert the right one per type over the enum. */
export const REVERSAL_BY_TYPE: Readonly<Record<AlertType, 'UNDO' | 'RESTORE' | 'OPEN_ORDER' | 'SIGN_OUT' | 'RECONCILE' | 'SECURITY'>> = {
  PRICE_CHANGE: 'UNDO',
  DELETION: 'RESTORE',
  REFUND: 'OPEN_ORDER',
  NEW_DEVICE_SIGNIN: 'SIGN_OUT',
  PAYOUT_DRIFT: 'RECONCILE',
  FAILED_ADMIN_LOGIN_BURST: 'SECURITY',
  RECOVERY_CODE_USED: 'SECURITY',
  KILL_SWITCH_USED: 'SECURITY',
};
