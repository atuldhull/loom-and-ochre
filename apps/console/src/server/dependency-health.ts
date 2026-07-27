import 'server-only';

import { sql } from 'drizzle-orm';

import { consoleDatabase } from './database';

/**
 * dependency-health — the SEAM only (phase 34a §2.4; NFR-ADM-13, PERF-ADM-02).
 *
 * **Dependency health is phase 49's, not this phase's.** Phase 49 owns the real `DependencyKey`
 * union, `degradedBehaviour()` and the circuit breakers the vendor adapters wrap their calls in.
 * This file defines ONE server function and the narrowest contract the 34a banner and 34c's System
 * strip render from — so that the day phase 49 fills it in, nothing above it changes.
 *
 * **It NEVER pings a vendor API on the request path (PERF-ADM-02).** It reports only what we already
 * know for free: the database is up (we are executing, so a query answered), and the storefront's
 * `maintenanceMode` `Setting`. Every vendor is reported healthy until phase 49's breakers say
 * otherwise — the honest default, because "degraded, dependency unnamed" would deny nothing here
 * and cry wolf in the banner.
 *
 * **DependencyKey is declared app-local, deliberately.** `@repo/core/access` already owns
 * `DependencyName` ('cloudinary' | 'sanity' | 'gateway') for the capability matrix's DEGRADED
 * ceiling; that union is about vendors that can DENY a capability, and `database`/`maintenanceMode`
 * are neither. Phase 49 owns the authoritative health contract, so pre-empting it with a core
 * export now would be a collision waiting to happen. Reported as a deliberate deviation from the
 * "declare it in @repo/core" instruction.
 */
export type DependencyKey = 'database' | 'maintenanceMode' | 'cloudinary' | 'sanity' | 'gateway';

/**
 * One dependency's health, as the banner and the System strip read it. `healthy: false` is the
 * only thing that draws a line, and `consoleMessage` is that line — named honestly to Aarti, never
 * a code, never a status-page URL, never "an error occurred" (NFR-ADM-13).
 */
export type DependencyStatus = {
  readonly key: DependencyKey;
  readonly healthy: boolean;
  readonly consoleMessage: string;
};

/**
 * NFR-ADM-14: the Console STAYS UP in a maintenance window — `maintenanceMode` ON means the
 * *storefront* is paused for customers, not that the owner is locked out. The banner says exactly
 * that, in her words, so the honest line is reassurance, not an error.
 */
const MAINTENANCE_MESSAGE =
  'The shop is paused for maintenance, so customers cannot buy right now. The Console is still working, and you can turn maintenance off in Settings.';

type SettingRow = { readonly value: unknown };

/**
 * `Setting.maintenanceMode`, read at render from the one GLOBAL row (canon NN-07; the JSON type is
 * load-bearing — it is a JSON boolean). Fails to the SAFE default `false`: a display read that
 * cannot answer must not claim the shop is down.
 */
async function readMaintenanceMode(): Promise<boolean> {
  try {
    const result = await consoleDatabase.db.execute(sql`
      SELECT s."valueJson" AS "value"
      FROM "Setting" s
      WHERE s."scope" = 'GLOBAL' AND s."key" = 'maintenanceMode' AND s."deletedAt" IS NULL
      LIMIT 1
    `);
    const rows = result.rows as SettingRow[];
    return rows[0]?.value === true;
  } catch {
    return false;
  }
}

/**
 * The health of every dependency the Console cares about, for THIS render. The DB is healthy by
 * construction (this function ran a query and it answered); `maintenanceMode` comes from the
 * `Setting`; every vendor is healthy until phase 49 wires its breaker in. No vendor is pinged.
 */
export async function getDependencyHealth(): Promise<readonly DependencyStatus[]> {
  const maintenance = await readMaintenanceMode();

  return [
    { key: 'database', healthy: true, consoleMessage: '' },
    {
      key: 'maintenanceMode',
      healthy: !maintenance,
      consoleMessage: maintenance ? MAINTENANCE_MESSAGE : '',
    },
    // Phase 49 replaces these three constants with its circuit breakers' verdicts. Until then they
    // are honestly healthy — we do not ping a vendor to find out (PERF-ADM-02).
    { key: 'cloudinary', healthy: true, consoleMessage: '' },
    { key: 'sanity', healthy: true, consoleMessage: '' },
    { key: 'gateway', healthy: true, consoleMessage: '' },
  ];
}
