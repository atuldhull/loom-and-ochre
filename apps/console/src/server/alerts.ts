import 'server-only';

import {
  createAlertEventStore,
  type AlertEventStore,
  type Executor,
} from '@repo/db/repositories/alert-event';

import { consoleDatabase } from './database';

/**
 * THE ONLY PLACE `apps/console` WRITES AN `AlertEvent` ROW (phase 31b §2.1).
 *
 * **A ROW IS NOT A MESSAGE.** Nothing here sends anything: no Resend, no Better Stack, no email,
 * no phone call, no `sentAt`. Delivery is **phase 33**, and it reads these rows. Writing half a
 * delivery pipeline early would mean inventing phase 33's decisions about retries, batching and
 * escalation, and would leave an alert path nobody has tested end to end.
 *
 * **`channel` is `NOT NULL` (canon #36) and both rows below choose `EMAIL`, deliberately.** The
 * two values are `EMAIL` (Resend) and `PHONE_CALL` (Better Stack escalation, highest severity
 * only). A sign-in from a new device — or a session whose IP and browser both changed on a train
 * — is something Aarti must SEE, promptly, and be able to act on; it is not something worth
 * ringing her phone at 3am for. `PHONE_CALL` is reserved for the events that mean money is
 * moving or the shop is down.
 *
 * **`AlertEvent.type` (canon #36) is a CLOSED enum with no session-drift value**, so `SEC-232`'s
 * drift alert reuses `NEW_DEVICE_SIGNIN` and distinguishes itself in the payload's `reason`.
 * That is a canon gap, flagged for the Lead PM in this phase's report and **not resolved here** —
 * adding a ninth enum value is a canon amendment, not a builder's call.
 */

/** Why a `NEW_DEVICE_SIGNIN` row exists. It is payload data, never a second `type`. */
export type NewDeviceAlertReason = 'SIGN_IN' | 'SESSION_DRIFT';

export type NewDeviceAlertInput = {
  readonly adminUserId: string;
  readonly sessionId: string;
  readonly reason: NewDeviceAlertReason;
};

/**
 * **THE CLONED-AUTHENTICATOR SIGNAL (phase 31c §2.1).** An assertion whose `signCount` did not
 * increase means either a replay or a second copy of a private key that is supposed to be
 * unextractable. There is no benign reading of it.
 *
 * **CANON GAP, FLAGGED AND NOT RESOLVED HERE.** `AlertEvent.type` (canon #36) is a CLOSED enum
 * with no cloned-authenticator value, and adding a ninth value is a canon amendment rather than a
 * builder's call. So the row is written as `FAILED_ADMIN_LOGIN_BURST` and distinguishes itself in
 * `payloadJson.reason`, exactly as `SEC-232`'s drift alert borrows `NEW_DEVICE_SIGNIN`.
 *
 * **`channel = 'PHONE_CALL'`, and it is the only one in this build.** 31b reserved the phone for
 * "money is moving or the shop is down"; a cloned admin passkey is the event that leads to both,
 * and phase 31c §2.1 names the channel explicitly. Aarti should be woken up for this one.
 *
 * The payload carries the device pair, which `writeNewDeviceSignIn` deliberately does not.
 * That is §2.1's own field list and it is the right trade here: the session is REVOKED on this
 * path, so phase 33 cannot join to a live row for the device, and an alert that says "somebody
 * cloned your key" without saying from where is an alert she cannot act on. Still no token, no
 * challenge, no public key.
 */
export type ClonedAuthenticatorAlertInput = {
  readonly adminUserId: string;
  readonly credentialId: string;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly city: string | null;
};

/** The one `reason` this row can carry. A constant, so the writer and the specs cannot drift. */
export const SIGN_COUNT_REGRESSION_REASON = 'SIGN_COUNT_REGRESSION';

/**
 * **THE RECOVERY-REDEMPTION ALERT (phase 31d §2.1; `SEC-218`, canon §13.4).**
 *
 * **TWO ROWS, AND THIS IS THE CANON GAP, FLAGGED AND NOT RESOLVED.** Canon §13.4 requires an
 * email **and** a phone call when a recovery code is used; `AlertEvent.channel` (canon #36) is
 * `NOT NULL` and holds exactly ONE value. So this writes two rows with the same `type` and the
 * same payload — one `EMAIL`, one `PHONE_CALL`, both `sentAt = null`. The alternative would have
 * been to amend the enum to a set, which is a canon amendment and not a builder's call.
 *
 * `RECOVERY_CODE_USED` is a real `alert_type` value (canon #36 v2.1 added it), so unlike the
 * cloned-authenticator row this one does NOT have to borrow somebody else's type.
 *
 * **The payload names device, IP and city and NEVER the code.** There is no field here that could
 * hold one — §2.1's rule, enforced by the parameter list rather than by a reviewer's memory.
 */
export type RecoveryCodeUsedAlertInput = {
  readonly adminUserId: string;
  readonly sessionId: string;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly city: string | null;
};

/**
 * **THE RECOVERY-PATH LOCKOUT ALERT (phase 31d §2.1, AC-3).** Four attempts in an hour lock the
 * recovery path for 24 h, and `SEC-ADM-04` says an alert fires with it.
 *
 * `FAILED_ADMIN_LOGIN_BURST` is used as-is and is **not** a borrowed type here: a burst of failed
 * admin logins is literally what happened. `channel = 'EMAIL'`, deliberately — 31b reserved the
 * phone for "money is moving or the shop is down", and the realistic author of four wrong codes at
 * 11pm is Aarti herself with the printed sheet in her hand. Waking her with a phone call for her
 * own typos is how an owner learns to ignore the phone call that matters.
 */
export type RecoveryLockedAlertInput = {
  readonly adminUserId: string;
  readonly ip: string | null;
  readonly userAgent: string | null;
};

export const RECOVERY_RATE_LIMITED_REASON = 'RECOVERY_CODE_RATE_LIMITED';

/**
 * **THE WRITE-PATH ALERT (phase 32c §2.3).** An `ActionDefinition` that declares `alert` gets one
 * `AlertEvent` row per call — on the mutation that succeeded, and on the authenticated denial
 * that did not. Canon §6 rule 8 wants the owner told when a price changes, something is deleted
 * or money moves back; §24.5.4 wants her told when somebody with a session was refused one of
 * those.
 *
 * **A ROW IS NOT A MESSAGE.** `sentAt` stays null and nothing is delivered — phase 33 reads these.
 *
 * `channel = 'EMAIL'`, following 31b's rule: the phone is for "money is moving or the shop is
 * down", and phase 33 owns the escalation decision, not this writer.
 *
 * The type is passed in by the action's own definition and is already one of canon #36's closed
 * `alert_type` values — no enum is borrowed and none is invented here.
 */
export type ActionAlertInput = {
  readonly type: 'PRICE_CHANGE' | 'DELETION' | 'REFUND' | 'NEW_DEVICE_SIGNIN';
  readonly adminUserId: string;
  /** `domain.verb`, e.g. `product.softDelete`. */
  readonly actionId: string;
  readonly entityType: string;
  /** `null` on a denial: nothing was reached, so there is no row to name. */
  readonly entityId: string | null;
  readonly outcome: 'DONE' | 'DENIED';
};

/**
 * **THE KILL-SWITCH ALERT (phase 33f §2.2/§2.3; `SEC-242`/`SEC-244`, `SEC-250`).** The studio was
 * locked or released. `KILL_SWITCH_USED` is one of the closed eight (canon #36) — the LOCK vs
 * RELEASE distinction is an `outcome` in the payload, **never a ninth `AlertType`**.
 *
 * **TWO ROWS — email AND phone call**, per the 33d policy (`channelsFor(KILL_SWITCH_USED)` names
 * both): a release that alerts nobody is how a stolen studio stays stolen. Written on the CALLER's
 * executor inside the lock/unlock transaction, so a rolled-back mutation never leaves an alert
 * claiming the studio moved. It carries who / when / from where (`SEC-250`) and never a credential.
 */
export type KillSwitchAlertInput = {
  /** The acting owner, or `null` when the lock came through the session-less alert LINK (33g). */
  readonly adminUserId: string | null;
  readonly outcome: 'LOCKED' | 'RELEASED';
  /** ISO-8601 — the instant the studio was locked or released. */
  readonly at: string;
  readonly ip: string | null;
  readonly userAgent: string | null;
  /** How it was triggered — `'CONSOLE'` here; `'ALERT_LINK'` arrives with 33g. */
  readonly source: 'CONSOLE' | 'ALERT_LINK';
};

/**
 * **THE SCHEDULED-PUBLISH-BLOCKED ALERT (phase 35d §2.3).** The unattended publish job fired, the
 * fire-time publish gate refused, and the Product was returned to `DRAFT` — so the drop that was
 * meant to go live did not, and Aarti must find out. Written on the CALLER's executor INSIDE the
 * job's transaction, so a rolled-back revert never leaves an alert claiming a publish failed that
 * did not.
 *
 * **CANON GAP, FLAGGED AND NOT RESOLVED HERE.** `AlertEvent.type` (canon #36) is a CLOSED enum of
 * eight with no "drop failed" / "scheduled publish blocked" member — FLOW-21 names the concept
 * (`AlertEvent (drop failed)`) but a ninth value is a canon amendment, not a builder's call (exactly
 * as the cloned-authenticator and session-drift rows flagged their own gaps). This borrows
 * `PAYOUT_DRIFT` — the one type whose role is already "an automated backstop found a discrepancy and
 * is telling the owner", `EMAIL`-only, which the 33e composer safely SKIPS (no misleading
 * half-render) — and distinguishes itself in `payloadJson.reason`. `entityId` is the Product (the
 * SEC-252 dedup subject), so a same-minute re-fire collapses.
 */
export type ScheduledPublishBlockedAlertInput = {
  readonly productId: string;
  readonly failureCount: number;
  readonly failureCodes: readonly string[];
};

export function createAdminAlertWriter(executor: Executor): {
  writeNewDeviceSignIn(input: NewDeviceAlertInput): Promise<void>;
  writeClonedAuthenticator(input: ClonedAuthenticatorAlertInput): Promise<void>;
  writeRecoveryCodeUsed(input: RecoveryCodeUsedAlertInput): Promise<void>;
  writeRecoveryPathLocked(input: RecoveryLockedAlertInput): Promise<void>;
  writeActionAlert(input: ActionAlertInput): Promise<void>;
  writeKillSwitchUsed(input: KillSwitchAlertInput): Promise<void>;
  writeScheduledPublishBlocked(input: ScheduledPublishBlockedAlertInput): Promise<void>;
} {
  const store: AlertEventStore = createAlertEventStore(executor);

  return {
    async writeNewDeviceSignIn(input: NewDeviceAlertInput): Promise<void> {
      await store.insert({
        type: 'NEW_DEVICE_SIGNIN',
        channel: 'EMAIL',
        // The session is the entity this alert is about (33d dedup + 33e join).
        entityId: input.sessionId,
        // IDS ONLY. Phase 33 joins to `Session` for the device, the city and the last-seen
        // instant when it composes the message; an alert queue that carries a raw IP or a
        // user-agent is a second copy of data that already has a home and a retention policy.
        payloadJson: {
          adminUserId: input.adminUserId,
          sessionId: input.sessionId,
          reason: input.reason,
        },
      });
    },

    async writeClonedAuthenticator(input: ClonedAuthenticatorAlertInput): Promise<void> {
      await store.insert({
        type: 'FAILED_ADMIN_LOGIN_BURST',
        channel: 'PHONE_CALL',
        // The account is the entity (33d). `credentialId` is a WebAuthn handle, not a uuid, so it
        // stays in the payload, never in the uuid `entityId` column.
        entityId: input.adminUserId,
        payloadJson: {
          reason: SIGN_COUNT_REGRESSION_REASON,
          adminUserId: input.adminUserId,
          credentialId: input.credentialId,
          ip: input.ip,
          userAgent: input.userAgent,
          city: input.city,
        },
      });
    },

    async writeRecoveryCodeUsed(input: RecoveryCodeUsedAlertInput): Promise<void> {
      const payloadJson = {
        adminUserId: input.adminUserId,
        sessionId: input.sessionId,
        // The device pair, exactly as the cloned-authenticator row carries it and for the same
        // reason: every OTHER session was just revoked, so phase 33 has no live row to join to,
        // and "somebody used a recovery code" without saying from where is unactionable.
        ip: input.ip,
        userAgent: input.userAgent,
        city: input.city,
      };

      // Canon §13.4 wants BOTH, and `channel` holds one. Two rows, written one after the other on
      // the caller's executor — inside the redemption transaction, so a rolled-back redemption
      // never leaves an alert claiming it happened. The dedup key includes `channel`, so these two
      // rows survive (33d); `entityId` is the account.
      await store.insert({ type: 'RECOVERY_CODE_USED', channel: 'EMAIL', entityId: input.adminUserId, payloadJson });
      await store.insert({ type: 'RECOVERY_CODE_USED', channel: 'PHONE_CALL', entityId: input.adminUserId, payloadJson });
    },

    async writeRecoveryPathLocked(input: RecoveryLockedAlertInput): Promise<void> {
      await store.insert({
        type: 'FAILED_ADMIN_LOGIN_BURST',
        channel: 'EMAIL',
        entityId: input.adminUserId, // the account (33d)
        payloadJson: {
          reason: RECOVERY_RATE_LIMITED_REASON,
          adminUserId: input.adminUserId,
          ip: input.ip,
          userAgent: input.userAgent,
        },
      });
    },

    async writeActionAlert(input: ActionAlertInput): Promise<void> {
      await store.insert({
        type: input.type,
        channel: 'EMAIL',
        // Phase 33d — the entity the alert is about, for the SEC-252 dedup key and 33e's join. Null
        // on a denial (nothing was reached). Two price changes to the SAME variant in one minute now
        // collapse to one row; a change to a DIFFERENT variant is its own row.
        entityId: input.entityId,
        // IDS AND NAMES ONLY, like every other row here. What changed is in the `AuditLog` row
        // the same transaction wrote; an alert queue that carried a second copy of the payload
        // would be a second copy of data that already has a home and a retention policy.
        payloadJson: {
          adminUserId: input.adminUserId,
          action: input.actionId,
          entityType: input.entityType,
          entityId: input.entityId,
          outcome: input.outcome,
        },
      });
    },

    async writeKillSwitchUsed(input: KillSwitchAlertInput): Promise<void> {
      const payloadJson = {
        adminUserId: input.adminUserId,
        // LOCKED vs RELEASED lives here, NOT in a ninth AlertType (canon #36 is closed at eight).
        outcome: input.outcome,
        at: input.at,
        source: input.source,
        // Who / when / from where (SEC-250). Never a credential, never a token.
        ip: input.ip,
        userAgent: input.userAgent,
      };
      // BOTH channels (33d policy for KILL_SWITCH_USED), the account as the entity. The SEC-252
      // dedup key includes `channel`, so these two rows survive; a same-minute re-lock collapses.
      await store.insert({ type: 'KILL_SWITCH_USED', channel: 'EMAIL', entityId: input.adminUserId, payloadJson });
      await store.insert({ type: 'KILL_SWITCH_USED', channel: 'PHONE_CALL', entityId: input.adminUserId, payloadJson });
    },

    async writeScheduledPublishBlocked(input: ScheduledPublishBlockedAlertInput): Promise<void> {
      await store.insert({
        // Borrowed, and flagged on the type above — no "drop failed" member exists in the closed
        // enum. `EMAIL` only: a blocked drop is something to SEE and act on, not to be woken for.
        type: 'PAYOUT_DRIFT',
        channel: 'EMAIL',
        entityId: input.productId,
        payloadJson: {
          reason: 'SCHEDULED_PUBLISH_GATE_FAILED',
          productId: input.productId,
          failureCount: input.failureCount,
          failureCodes: input.failureCodes,
        },
      });
    },
  };
}

/** The writer bound to the console's own pool. */
export const adminAlerts = createAdminAlertWriter(consoleDatabase.db);
