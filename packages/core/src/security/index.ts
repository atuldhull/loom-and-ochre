/**
 * core/security — the CSP + security-header builder (phase 49A).
 *
 * Reachable via the `"./security"` subpath: `import { buildCsp } from '@repo/core/security'`. Kept
 * OUT of the core barrel (`@repo/core`) on purpose, like `alerts`/`authz`/`admin-auth`: both origins
 * import it directly, and there is no reason for it to ride along on every unrelated `@repo/core`
 * import. It is origin-agnostic — it names no vendor and contains no admin- or checkout-only code —
 * so it is safe in both bundles (`SEC-201`/`SEC-207`).
 */

export {
  buildCsp,
  buildSecurityHeaders,
  isCheckoutPath,
  isNoStore,
  isNoindex,
  isPublicMedia,
  trustedTypesEnforced,
  CSP_REPORT_PATH,
  HSTS_VALUE,
  PERMISSIONS_POLICY_VALUE,
  REPORTING_ENDPOINTS_VALUE,
  PUBLIC_NO_STORE_PREFIXES,
  PUBLIC_NOINDEX_PREFIXES,
  TRUSTED_TYPES_REPORT_ONLY,
} from './csp';
export type { CspContext, CspHosts, GatewayCspContribution, Origin } from './csp';
