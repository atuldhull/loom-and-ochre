/**
 * Phase 1 parsed the environment here. Phase 3 moved the single Zod parse to `@repo/env`
 * (§1.2.1: `@repo/db` needs it, and a package must not import from an app). This re-export
 * keeps every existing import site compiling. There is still exactly one env schema and
 * exactly one `process.env` read, and it is not here.
 */
export { env } from '@repo/env';
export type { Env } from '@repo/env';
