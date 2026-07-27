/**
 * The six ceremony endpoints, named once (phase 31c §2.2).
 *
 * The route handlers and the client components both import these constants, so a path can never
 * be spelled two ways — and `SEC-227` is honest about the fact that a server action's id is
 * enumerable anyway: **hiding an endpoint is not security, `assertAdminAction` is.**
 */
export const PASSKEY_REGISTRATION_BEGIN_PATH = '/api/admin/passkey/registration/begin';
export const PASSKEY_REGISTRATION_FINISH_PATH = '/api/admin/passkey/registration/finish';
export const PASSKEY_ASSERTION_BEGIN_PATH = '/api/admin/passkey/assertion/begin';
export const PASSKEY_ASSERTION_FINISH_PATH = '/api/admin/passkey/assertion/finish';
export const RECOVERY_GENERATE_PATH = '/api/admin/recovery/generate';
export const RECOVERY_ACKNOWLEDGE_PATH = '/api/admin/recovery/acknowledge';

/**
 * Phase 31d's five. `PASSKEY_STEPUP_PATH` finishes `admin.stepUp(actionClass)` — 31c built the
 * action and deliberately left it routeless; §2.4 wires it for the two buttons on
 * `/settings/security` and nothing else. The assertion it verifies is BEGUN through
 * `PASSKEY_ASSERTION_BEGIN_PATH`, because a step-up assertion and a sign-in assertion mint the
 * same options from the same ceremony and a second begin endpoint would be a second challenge
 * path.
 */
export const RECOVERY_REDEEM_PATH = '/api/admin/recovery/redeem';
export const PASSKEY_STEPUP_PATH = '/api/admin/passkey/stepup';
export const CREDENTIAL_REVOKE_PATH = '/api/admin/credential/revoke';
export const SESSION_REVOKE_PATH = '/api/admin/session/revoke';
export const SESSION_REVOKE_ALL_PATH = '/api/admin/session/revoke-all';

/**
 * Phase 34c — Today's ONE mutation. `POST /api/admin/undo` → the EXISTING `audit.undo` action
 * (phase 32e). Not a new server action: a thin HTTP adapter, exactly like `session/revoke` above.
 * The action's own gate does all the authorisation (SM-03); this path just names the way in.
 */
export const ADMIN_UNDO_PATH = '/api/admin/undo';
