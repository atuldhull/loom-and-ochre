import { dbUnpooled, pools } from '@repo/db';
import { sql } from 'drizzle-orm';

/**
 * THE APPEND-ONLY GUARD (phase 32b §2.5, `SEC-246`, DM-05, canon §6 rule 8).
 *
 *     pnpm tsx scripts/check-audit-grants.ts [table] [role]
 *
 * Two assertions, against the REAL database, because both of them are statements about
 * Postgres and neither can be proven by reading TypeScript:
 *
 *   1. the application role (`bua_app`) holds **no `UPDATE`, no `DELETE` and no `TRUNCATE`**
 *      grant on `"AuditLog"` — checked twice, once through `information_schema.role_table_grants`
 *      (the catalogue view §2.5 names) and once through `has_table_privilege()` (which is
 *      authoritative even when a grant arrives by a route the view does not list);
 *   2. `audit_log_immutable()` still exists, and BOTH of its triggers are still attached to
 *      `"AuditLog"` and still ENABLED — the `BEFORE UPDATE OR DELETE … FOR EACH ROW` one and
 *      the `BEFORE TRUNCATE … FOR EACH STATEMENT` one. The trigger is what binds the TABLE
 *      OWNER, and the application still connects as the owner today, so grants alone would
 *      protect nothing.
 *
 * Exit 0, silent, when both hold. Exit 1 NAMING WHAT IS MISSING when either does not.
 *
 * The table and role are arguments so that the guard can be pointed at something it must NOT
 * pass on — `pnpm tsx scripts/check-audit-grants.ts Product` is the deliberately-broken run
 * (`Product` carries the default-privileges `UPDATE` grant and no immutability trigger).
 * **A guard you have never watched fail is not a guard.**
 *
 * It runs in `pnpm check` and in CI's `db` job — not just on somebody's laptop.
 */

const TABLE = process.argv[2] ?? 'AuditLog';
const ROLE = process.argv[3] ?? 'bua_app';

/** DELETE and TRUNCATE are never granted on any table, for any role, ever (migration 0003). */
const FORBIDDEN_PRIVILEGES = ['UPDATE', 'DELETE', 'TRUNCATE'] as const;

const TRIGGER_FUNCTION = 'audit_log_immutable';

const failures: string[] = [];

async function checkGrants(): Promise<void> {
  const granted = await dbUnpooled.execute(sql`
    SELECT "privilege_type"
    FROM information_schema.role_table_grants
    WHERE "grantee" = ${ROLE}
      AND "table_schema" = 'public'
      AND "table_name" = ${TABLE}
  `);

  for (const row of granted.rows as unknown as ReadonlyArray<{ privilege_type: string }>) {
    if ((FORBIDDEN_PRIVILEGES as readonly string[]).includes(row.privilege_type)) {
      failures.push(
        `GRANT: role "${ROLE}" holds ${row.privilege_type} on "${TABLE}" ` +
          `(information_schema.role_table_grants). The ledger is append-only — SEC-246.`,
      );
    }
  }

  // The catalogue view lists a grant only when a currently enabled role is the grantor or the
  // grantee. `has_table_privilege` asks Postgres the question directly, so a grant that arrived
  // by any other route is caught too.
  const effective = await dbUnpooled.execute(sql`
    SELECT
      has_table_privilege(${ROLE}, ${`public."${TABLE}"`}, 'UPDATE')   AS "canUpdate",
      has_table_privilege(${ROLE}, ${`public."${TABLE}"`}, 'DELETE')   AS "canDelete",
      has_table_privilege(${ROLE}, ${`public."${TABLE}"`}, 'TRUNCATE') AS "canTruncate"
  `);
  const effectiveRow = (
    effective.rows as unknown as ReadonlyArray<{
      canUpdate: boolean;
      canDelete: boolean;
      canTruncate: boolean;
    }>
  )[0];

  if (effectiveRow === undefined) {
    failures.push(`GRANT: could not read effective privileges for "${ROLE}" on "${TABLE}".`);
    return;
  }
  if (effectiveRow.canUpdate) {
    failures.push(`GRANT: has_table_privilege says "${ROLE}" can UPDATE "${TABLE}" (SEC-246).`);
  }
  if (effectiveRow.canDelete) {
    failures.push(`GRANT: has_table_privilege says "${ROLE}" can DELETE "${TABLE}" (SEC-246).`);
  }
  if (effectiveRow.canTruncate) {
    failures.push(`GRANT: has_table_privilege says "${ROLE}" can TRUNCATE "${TABLE}" (SEC-246).`);
  }
}

async function checkTriggers(): Promise<void> {
  const functionRows = await dbUnpooled.execute(sql`
    SELECT p."proname"
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n."nspname" = 'public' AND p."proname" = ${TRIGGER_FUNCTION}
  `);
  if (functionRows.rows.length === 0) {
    failures.push(
      `TRIGGER FUNCTION: ${TRIGGER_FUNCTION}() does not exist. ` +
        `Nothing stops the table OWNER from rewriting the ledger (DM-05).`,
    );
  }

  // `tgtype` is a bitmask: 1 = FOR EACH ROW, 2 = BEFORE, 8 = UPDATE, 16 = DELETE, 32 = TRUNCATE.
  const triggerRows = await dbUnpooled.execute(sql`
    SELECT t."tgname", t."tgenabled", t."tgtype", f."proname"
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_proc f ON f.oid = t.tgfoid
    WHERE n."nspname" = 'public' AND c."relname" = ${TABLE} AND NOT t."tgisinternal"
  `);

  const triggers = triggerRows.rows as unknown as ReadonlyArray<{
    tgname: string;
    tgenabled: string;
    tgtype: number;
    proname: string;
  }>;

  const guards = triggers.filter((t) => t.proname === TRIGGER_FUNCTION);

  for (const disabled of guards.filter((t) => t.tgenabled !== 'O' && t.tgenabled !== 'A')) {
    failures.push(
      `TRIGGER: ${disabled.tgname} on "${TABLE}" is DISABLED (tgenabled='${disabled.tgenabled}').`,
    );
  }

  const enabled = guards.filter((t) => t.tgenabled === 'O' || t.tgenabled === 'A');
  const covers = (mask: number) => enabled.some((t) => (t.tgtype & mask) === mask);

  // BEFORE (2) + UPDATE (8) + DELETE (16), FOR EACH ROW (1).
  if (!covers(1 | 2 | 8)) {
    failures.push(
      `TRIGGER: no enabled BEFORE UPDATE … FOR EACH ROW trigger on "${TABLE}" runs ${TRIGGER_FUNCTION}().`,
    );
  }
  if (!covers(1 | 2 | 16)) {
    failures.push(
      `TRIGGER: no enabled BEFORE DELETE … FOR EACH ROW trigger on "${TABLE}" runs ${TRIGGER_FUNCTION}().`,
    );
  }
  // BEFORE (2) + TRUNCATE (32), FOR EACH STATEMENT (bit 1 clear).
  if (!covers(2 | 32)) {
    failures.push(
      `TRIGGER: no enabled BEFORE TRUNCATE trigger on "${TABLE}" runs ${TRIGGER_FUNCTION}().`,
    );
  }
}

async function main(): Promise<void> {
  await checkGrants();
  await checkTriggers();

  if (failures.length > 0) {
    console.error(
      `check-audit-grants: "${TABLE}" is NOT append-only. ${failures.length} failure(s):`,
    );
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
  }
}

await main()
  .catch((error: unknown) => {
    console.error(
      `check-audit-grants: could not verify "${TABLE}" —`,
      error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pools.poolUnpooled.end();
    await pools.pool.end();
  });
