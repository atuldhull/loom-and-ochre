/**
 * core/admin-auth — the two pure decisions the admin door makes (phase 30b §2.1).
 *
 * REACHABLE ONLY VIA THE `"./admin-auth"` SUBPATH: `import { evaluateAdminGate } from
 * '@repo/core/admin-auth'`. It is deliberately absent from the core barrel
 * (`packages/core/src/index.ts`) — see the note there, and `SEC-201`.
 *
 * Framework-free, like the rest of `core/`: no Next, no React, no ORM, no vendor SDK, no Node
 * crypto import, no env read, no `any`.
 */

export { EmptyAdminAllowlistError, isAllowlisted, parseAllowlist } from './allowlist';
export { evaluateAdminGate } from './gate';
export type { AdminGateInput, AdminGateResult } from './gate';
