import 'server-only';

import { money } from '@repo/core';
import type { AlertDeliveryEvent, AlertView } from '@repo/core/alerts';

/**
 * apps/console/src/server/alert-compose — turns an `AlertEvent`'s IDS-ONLY `payloadJson` into the
 * rich `AlertView` a template renders (phase 33e composer).
 *
 * The emitter (`server/alerts.ts`) deliberately writes ids only ("phase 33 joins for the rest"), so
 * the rich SEC-250 fields — old→new, the `deltaSentence`, the DEVICE — are assembled HERE, at
 * dispatch, by reading the `AuditLog` row the same transaction wrote (33c stored `before`, `after`
 * with the `deltaSentence`, `ip`/`userAgent`, and the actor) plus, where needed, the `Session`.
 *
 * A FACTORY over injected readers, so a spec drives it with fakes and no DB. **Defensive on purpose:
 * a payload whose ids no longer resolve (a deleted entity, a race, a pre-33c row) returns `null` —
 * the adapter then SKIPS it rather than crash the dispatcher. The `AuditLog` still holds the truth.**
 *
 * PRICE_CHANGE is composed in full (the flagship). The other types compose the fields their payload
 * already carries; richer per-type composition (e.g. joining `Session` for a new-device alert's
 * geo) is a follow-up — flagged — and until then they render with what the payload holds.
 */

/** One `AuditLog` row, reduced to what the alert composer needs. */
export type AuditReadForAlert = {
  readonly id: string;
  readonly beforeJson: unknown;
  readonly afterJson: unknown;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly actorId: string | null;
  readonly mode: string;
} | null;

export type AlertComposeReaders = {
  /** The NEWEST `AuditLog` row for an entity — how the composer finds the `auditId` + before/after. */
  readonly latestAudit: (entityType: string, entityId: string) => Promise<AuditReadForAlert>;
  /** A human label for a variant's product (the alert subject). `null` ⇒ a generic label. */
  readonly productLabelByVariant: (variantId: string) => Promise<string | null>;
};

type Ids = Record<string, unknown>;

/** `"chrome (203.0.113.7)"` from a ledger row — the "which machine" SEC-250 insists on. */
function deviceOf(ip: string | null, userAgent: string | null): string {
  return `${userAgent ?? 'an unknown browser'} (${ip ?? 'unknown ip'})`;
}

/** A `{ minor: digit-string, currency }` money value from `jsonb`, or `null`. */
function moneyFromJson(value: unknown): ReturnType<typeof money> | null {
  if (value === null || typeof value !== 'object') return null;
  const record = value as { minor?: unknown; currency?: unknown };
  if (typeof record.minor !== 'string' || !/^\d+$/.test(record.minor)) return null;
  if (record.currency !== 'INR' && record.currency !== 'USD' && record.currency !== 'GBP' && record.currency !== 'EUR') {
    return null;
  }
  return money(BigInt(record.minor), record.currency);
}

export function createAlertComposer(readers: AlertComposeReaders) {
  return async function compose(event: AlertDeliveryEvent): Promise<AlertView | null> {
    const payload = (event.payloadJson ?? {}) as Ids;

    switch (event.type) {
      case 'PRICE_CHANGE': {
        const variantId = typeof payload.entityId === 'string' ? payload.entityId : null;
        if (variantId === null) return null;
        const audit = await readers.latestAudit('ProductVariant', variantId);
        if (audit === null) return null;

        const oldPrice = moneyFromJson(audit.beforeJson);
        const after = audit.afterJson as { price?: unknown; deltaSentence?: unknown };
        const newPrice = moneyFromJson(after?.price);
        // No before/after money ⇒ this is a denial row, not a completed change — skip (33c defers the
        // forged-confirmation alert; the template supports the variant, nothing emits it yet).
        if (oldPrice === null || newPrice === null) return null;

        const label = (await readers.productLabelByVariant(variantId)) ?? 'a product';
        return {
          type: 'PRICE_CHANGE',
          outcome: 'DONE',
          productLabel: label,
          oldPrice,
          newPrice,
          deltaSentence: typeof after.deltaSentence === 'string' ? after.deltaSentence : '',
          actor: audit.actorId ?? 'you',
          surface: audit.mode === 'STUDIO' ? 'STUDIO' : 'CONSOLE',
          device: deviceOf(audit.ip, audit.userAgent),
          auditId: audit.id,
        };
      }

      case 'DELETION': {
        const entityId = typeof payload.entityId === 'string' ? payload.entityId : null;
        if (entityId === null) return null;
        const entityType = typeof payload.entityType === 'string' ? payload.entityType : 'entity';
        const audit = await readers.latestAudit(entityType, entityId);
        if (audit === null) return null;
        return {
          type: 'DELETION',
          entityLabel: typeof payload.entityType === 'string' ? payload.entityType : 'an item',
          actor: audit.actorId ?? 'you',
          device: deviceOf(audit.ip, audit.userAgent),
          auditId: audit.id,
        };
      }

      case 'NEW_DEVICE_SIGNIN':
        return { type: 'NEW_DEVICE_SIGNIN', device: 'a new device', when: event.createdAt.toISOString() };

      case 'RECOVERY_CODE_USED':
        return {
          type: 'RECOVERY_CODE_USED',
          device: deviceOf(
            typeof payload.ip === 'string' ? payload.ip : null,
            typeof payload.userAgent === 'string' ? payload.userAgent : null,
          ),
          when: event.createdAt.toISOString(),
        };

      case 'FAILED_ADMIN_LOGIN_BURST':
        return {
          type: 'FAILED_ADMIN_LOGIN_BURST',
          attempts: typeof payload.attempts === 'number' ? payload.attempts : 0,
          device: deviceOf(
            typeof payload.ip === 'string' ? payload.ip : null,
            typeof payload.userAgent === 'string' ? payload.userAgent : null,
          ),
        };

      case 'KILL_SWITCH_USED': {
        // Phase 33f wires this: `writeKillSwitchUsed` carries the outcome, actor, instant and device
        // directly in the payload (no join needed — the session was just revoked on a lock, so there
        // is no live row to read). The template renders "locked" vs "released" from `outcome`.
        const outcome = payload.outcome === 'RELEASED' ? 'RELEASED' : 'LOCKED';
        return {
          type: 'KILL_SWITCH_USED',
          outcome,
          actor: typeof payload.adminUserId === 'string' ? payload.adminUserId : 'you',
          when: typeof payload.at === 'string' ? payload.at : event.createdAt.toISOString(),
          device: deviceOf(
            typeof payload.ip === 'string' ? payload.ip : null,
            typeof payload.userAgent === 'string' ? payload.userAgent : null,
          ),
        };
      }

      // REFUND / PAYOUT_DRIFT are wired by their emitters (24a / a reconciliation job). Until those
      // carry a composable payload, they are skipped rather than half-rendered.
      default:
        return null;
    }
  };
}
