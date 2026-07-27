/**
 * core/authz/guarded-actions — the closed vocabularies the admin gate decides against
 * (phase 31a §2.2; PRD §24.5.4 `SEC-227`/`SEC-228`, §24.5.5 `SEC-230`…`SEC-232`; canon §13.11).
 *
 * Framework-free and value-only: no Next, no React, no ORM, no vendor SDK, no `any`, no clock.
 * Phase 32 fills the action registry with `AdminActionSpec` values; it does not change the type.
 */

/**
 * The classes of action that require a FRESH passkey assertion before they run
 * (`SEC-231`, `SEC-ADM-07`). Step-up is tracked PER CLASS, not as one global instant: a fresh
 * `PRICE` assertion must not silently authorise a `REFUND`.
 */
export const GUARDED_ACTION_CLASSES = [
  'PRICE',
  'DELETION',
  'REFUND',
  'SETTINGS',
  'CREDENTIAL',
  'ADMIN_USER',
  'RELIST',
  'MAINTENANCE',
  'PII_EXPORT',
] as const;

/**
 * The union is DERIVED from the array above rather than written twice. Phase 31b needs the
 * classes at runtime (the `factorsJson` Zod schema has to know which keys are legal), and two
 * hand-maintained copies of a closed vocabulary is exactly how a tenth class ends up validated
 * in one place and not the other. The union's members are unchanged.
 */
export type GuardedActionClass = (typeof GUARDED_ACTION_CLASSES)[number];

/**
 * `SEC-218`: for 24 hours after a recovery code is redeemed, the dangerous classes are frozen.
 *
 * `CREDENTIAL` is deliberately ABSENT. The whole point of redeeming a recovery code is to
 * enrol a new passkey; blocking `CREDENTIAL` during the cool-down would lock the owner out of
 * the recovery she just started.
 */
export const COOLDOWN_BLOCKED: readonly GuardedActionClass[] = [
  'PRICE',
  'DELETION',
  'REFUND',
  'SETTINGS',
];

/**
 * A SECURITY CONSTANT, not a `Setting` (NN-07 covers tunables an owner might legitimately
 * change; the idle ceiling of an admin session is not one of them). The absolute 8 h ceiling is
 * `ADMIN_SESSION_TTL_MINUTES` and lives in the console's env parse; this is the idle clock.
 */
export const ADMIN_SESSION_IDLE_MINUTES = 60;

/** `SEC-218`: hours after `max(AdminRecoveryCode.usedAt)` during which `COOLDOWN_BLOCKED` is frozen. */
export const RECOVERY_COOLDOWN_HOURS = 24;

/**
 * The one and only shape of an admin action. `guarded` ABSENT means no step-up is required —
 * and, just as importantly, that none is consulted: an action with no class has no `stepUpAt`
 * entry to be fresh.
 */
export type AdminActionSpec = {
  /** `domain.verb` (canon §8, Naming) — e.g. `admin.registerPasskey`, `product.updatePrice`. */
  readonly name: string;
  readonly mutating: boolean;
  readonly guarded?: GuardedActionClass;
};

/**
 * The six actions a session with `factors.passkey === false` may call, and NOTHING else.
 *
 * WHY THIS LIST EXISTS — read before "correcting" it. `SEC-ADM-05` literally says a
 * passkey-less session "is denied every capability except `admin.assertPasskey` and
 * `session.signOut`". Taken at its word that is unbuildable: passkey #1 can only ever be
 * registered FROM a session that has no passkey factor (first run, and again after a recovery
 * code), and `SEC-ADM-06` itself says a recovery code "permits only `admin.registerPasskey`" —
 * a mutation on exactly such a session. `PAGE-ADM-02` requires the same. This list is the
 * explicit, exhaustive resolution: six names, every one of them part of getting a passkey onto
 * the account, and nothing that touches the shop.
 */
export const BOOTSTRAP_ALLOWED: readonly string[] = [
  'admin.beginPasskeyRegistration',
  'admin.registerPasskey',
  'admin.beginAssertion',
  'admin.assertPasskey',
  'admin.redeemRecoveryCode',
  'session.signOut',
];

/**
 * `ADM-021` / AC-02.1: until there are TWO passkeys and the recovery codes have been
 * acknowledged, the Console is a wall with four doors — the three that finish setup, and the
 * way out.
 *
 * `ADM-021`'s own exemption list omits `admin.acknowledgeRecoveryCodes`, without which setup can
 * never complete (acknowledgement is itself a mutation, and it is blocked until it has
 * happened). It is included here deliberately; reported as a document conflict.
 *
 * **Phase 31c added `admin.beginPasskeyRegistration` for the SAME reason, and it is the same
 * document conflict a second time.** Enrolling passkey #2 is a two-step ceremony: the server
 * mints a challenge (`admin.beginPasskeyRegistration`), the authenticator answers it, the server
 * verifies (`admin.registerPasskey`). Exempting only the second half meant the first half was
 * refused `SETUP_INCOMPLETE` the moment passkey #1 lifted `factors.passkey` — so `/setup` could
 * never reach two passkeys and the wall became a cell. `admin.beginAssertion` is deliberately
 * NOT here: a session that has reached the setup wall already carries the passkey factor, so its
 * assertions run through `BOOTSTRAP_ALLOWED` before step 4 is ever reached.
 */
export const SETUP_ALLOWED: readonly string[] = [
  'admin.beginPasskeyRegistration',
  'admin.registerPasskey',
  'admin.generateRecoveryCodes',
  'admin.acknowledgeRecoveryCodes',
  'session.signOut',
];
