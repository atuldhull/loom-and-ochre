import { ACTOR_MODES, can, type ActorMode } from '@repo/core/access';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33f AC 1 — the KILL SWITCH's capabilities G14/G15 (`security.lock`/`security.unlock`,
 * X-24-01), over EVERY mode, with the client presumed hostile (`can()` is pure — a forged mode
 * string cannot reach past the closed `ActorMode` union). **Console owner only**: SM-11 makes
 * Studio's set a strict subset, and no staff or customer mode holds either. Default deny elsewhere.
 */

const CONSOLE: ActorMode = 'OWNER_CONSOLE';

describe('security.lock / security.unlock — the matrix rows (G14/G15, X-24-01)', () => {
  it('OWNER_CONSOLE holds both, when nothing unusual is happening', () => {
    expect(can(CONSOLE, 'security.lock', [])).toBe(true);
    expect(can(CONSOLE, 'security.unlock', [])).toBe(true);
  });

  it('NO other mode holds either — Studio, every staff mode, customer, visitor, guest (SM-11, default deny)', () => {
    for (const mode of ACTOR_MODES) {
      if (mode === CONSOLE) continue;
      expect(can(mode, 'security.lock', [])).toBe(false);
      expect(can(mode, 'security.unlock', [])).toBe(false);
    }
    // Named explicitly so the intent is unmissable: Studio never locks (its set is a strict subset).
    expect(can('OWNER_STUDIO', 'security.lock', [])).toBe(false);
    expect(can('OWNER_STUDIO', 'security.unlock', [])).toBe(false);
    expect(can('STAFF_EDITOR', 'security.lock', [])).toBe(false);
    expect(can('STAFF_FULFILMENT', 'security.unlock', [])).toBe(false);
    expect(can('STAFF_SUPPORT', 'security.lock', [])).toBe(false);
  });

  it('both survive a MAINTENANCE window — the panic button and the door back in must work in every state', () => {
    expect(can(CONSOLE, 'security.lock', ['MAINTENANCE'])).toBe(true);
    expect(can(CONSOLE, 'security.unlock', ['MAINTENANCE'])).toBe(true);
  });

  it('PREVIEW denies both, like every capability — preview is a render state, not a place to write', () => {
    expect(can(CONSOLE, 'security.lock', ['PREVIEW'])).toBe(false);
    expect(can(CONSOLE, 'security.unlock', ['PREVIEW'])).toBe(false);
  });

  it('neither depends on a vendor — a degraded system does not disarm the kill switch', () => {
    expect(can(CONSOLE, 'security.lock', ['DEGRADED'], { cloudinary: true, sanity: true, gateway: true })).toBe(true);
    expect(can(CONSOLE, 'security.unlock', ['DEGRADED'], { cloudinary: true, sanity: true, gateway: true })).toBe(true);
  });
});
