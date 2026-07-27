import type { WebAuthnRelyingParty } from '@repo/core/authz';
import { createSimpleWebAuthnPort } from '@repo/adapter-webauthn/simplewebauthn';
import { settingsRepository } from '@repo/db/repositories/settings';

import { env } from '../env';

/**
 * The WebAuthn port, bound to THIS origin's configuration (phase 31c §2.1).
 *
 * One place reads `WEBAUTHN_RP_ID` / `WEBAUTHN_RP_ORIGIN`, and it is this one. `SEC-216` is a
 * single line of configuration and it is load-bearing: the RP id is the **admin host**, never the
 * apex registrable domain, because a passkey scoped to the apex could be asserted from a
 * compromised `www.`. The RP id/origin are deploy config and NEVER a `Setting`: change the id and
 * every enrolled passkey stops working, so it cannot be owner-editable.
 *
 * The DISPLAY name, though — what the authenticator shows her when it asks for a fingerprint — is
 * `{{BRAND}} Studio Console`, and the brand is now a `Setting` (34g / NN-07). rpName never binds a
 * passkey (only the id does), so it is read LIVE per ceremony by `resolveAdminRelyingParty` and a
 * renamed shop shows the new name in the next prompt with no deploy.
 */
export const ADMIN_RP_NAME_SUFFIX = 'Studio Console';

/**
 * The static id/origin. `rpName` here is a neutral placeholder that is ALWAYS replaced per ceremony
 * by `resolveAdminRelyingParty` — kept static so `DEFAULT_DEPS` needs no async at module load.
 */
export const adminRelyingParty: WebAuthnRelyingParty = Object.freeze({
  rpId: env.WEBAUTHN_RP_ID,
  rpOrigin: env.WEBAUTHN_RP_ORIGIN,
  rpName: ADMIN_RP_NAME_SUFFIX,
});

/**
 * The relying party for one ceremony, with `rpName = {{BRAND}} Studio Console` from the live
 * `Setting` (34g). rp id/origin are the caller's deploy config unchanged; only the display name
 * follows the owner-editable brand. `brandName()` never throws and never returns empty, so the
 * prompt always carries a name.
 */
export async function resolveAdminRelyingParty(
  rp: WebAuthnRelyingParty = adminRelyingParty,
): Promise<WebAuthnRelyingParty> {
  const brand = await settingsRepository.brandName();
  return Object.freeze({ ...rp, rpName: `${brand} ${ADMIN_RP_NAME_SUFFIX}` });
}

/** The one implementation. Nothing else in `apps/console` names `@simplewebauthn/*`. */
export const adminWebAuthn = createSimpleWebAuthnPort();
