import type { Tx } from '../../human-codes';
import { setting } from '../../schema/ops';
import { seedId } from '../ids';

/**
 * Phase 33f — the `Setting.adminLockdown` seed row: the KILL SWITCH starts UNLOCKED (X-24-01,
 * `SEC-242`). An ABSENT row already means unlocked (the read defaults to `UNLOCKED`), so this seed
 * is for explicitness on a fresh DB, not correctness.
 *
 * **`onConflictDoNothing`, deliberately — NOT `DoUpdate`:** re-seeding a LIVE database must never
 * silently UNLOCK a studio the owner has locked. The row is written once, when it is absent; after
 * that only `admin.lockStudio`/`admin.unlockStudio` ever touch it.
 */

const ADMIN_LOCKDOWN_UNLOCKED = {
  locked: false,
  lockedAt: null,
  lockedBy: null,
  source: null,
  reason: null,
  unlockedAt: null,
} as const;

export async function seedAdminLockdown(tx: Tx): Promise<void> {
  await tx
    .insert(setting)
    .values({
      id: seedId('setting', 'adminLockdown'),
      key: 'adminLockdown',
      valueJson: ADMIN_LOCKDOWN_UNLOCKED,
      scope: 'GLOBAL' as const,
      updatedBy: null,
    })
    // Never overwrite a live lockdown state — see the header.
    .onConflictDoNothing({ target: [setting.key, setting.scope] });
}
