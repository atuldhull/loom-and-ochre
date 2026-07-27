import { describe, expect, it } from 'vitest';

import { can } from '../../../packages/core/src/access/capabilities';
import {
  ACTOR_MODES,
  DEGRADED_DEPENDENCY_UNKNOWN,
  deriveSystemStates,
  SYSTEM_STATES,
} from '../../../packages/core/src/access/modes';

/**
 * PRD §24.1.2 — the three composable system states, derived purely from the preview token,
 * `Setting.maintenanceMode` and dependency health. The caller reads `Setting`; this function
 * takes the values.
 */

const HEALTHY = {};

describe('deriveSystemStates (§24.1.2)', () => {
  it('given nothing unusual, when the states are derived, then the set is EMPTY — there is no NORMAL member; the empty set IS normal', () => {
    const snapshot = deriveSystemStates({
      previewToken: false,
      maintenanceMode: false,
      health: HEALTHY,
    });
    expect(snapshot.states).toEqual([]);
    expect(snapshot.degraded).toEqual({ cloudinary: false, sanity: false, gateway: false });
  });

  it('given a verified preview token, when the states are derived, then PREVIEW is present', () => {
    expect(
      deriveSystemStates({ previewToken: true, maintenanceMode: false, health: HEALTHY }).states,
    ).toEqual(['PREVIEW']);
  });

  it('given Setting.maintenanceMode = true, when the states are derived, then MAINTENANCE is present', () => {
    expect(
      deriveSystemStates({ previewToken: false, maintenanceMode: true, health: HEALTHY }).states,
    ).toEqual(['MAINTENANCE']);
  });

  it('given Cloudinary down, when the states are derived, then DEGRADED is present and names cloudinary alone', () => {
    const snapshot = deriveSystemStates({
      previewToken: false,
      maintenanceMode: false,
      health: { cloudinary: true },
    });
    expect(snapshot.states).toEqual(['DEGRADED']);
    expect(snapshot.degraded).toEqual({ cloudinary: true, sanity: false, gateway: false });
  });

  it('given Sanity down, when the states are derived, then DEGRADED names sanity alone', () => {
    expect(
      deriveSystemStates({ previewToken: false, maintenanceMode: false, health: { sanity: true } })
        .degraded,
    ).toEqual({ cloudinary: false, sanity: true, gateway: false });
  });

  it('given a gateway down, when the states are derived, then DEGRADED names gateway alone', () => {
    expect(
      deriveSystemStates({ previewToken: false, maintenanceMode: false, health: { gateway: true } })
        .degraded,
    ).toEqual({ cloudinary: false, sanity: false, gateway: true });
  });

  it('given maintenance AND a downed vendor, when the states are derived, then BOTH are present — they compose (FR-MODE-003)', () => {
    const snapshot = deriveSystemStates({
      previewToken: false,
      maintenanceMode: true,
      health: { sanity: true },
    });
    expect(snapshot.states).toEqual(['MAINTENANCE', 'DEGRADED']);
    expect(can('OWNER_CONSOLE', 'content.write', snapshot.states, snapshot.degraded)).toBe(false);
  });

  it('given all three at once, when the states are derived, then all three are present', () => {
    expect(
      deriveSystemStates({
        previewToken: true,
        maintenanceMode: true,
        health: { cloudinary: true, sanity: true, gateway: true },
      }).states,
    ).toEqual(['PREVIEW', 'MAINTENANCE', 'DEGRADED']);
  });

  it('given a health record whose flags are explicitly false, when the states are derived, then DEGRADED is absent', () => {
    expect(
      deriveSystemStates({
        previewToken: false,
        maintenanceMode: false,
        health: { cloudinary: false, sanity: false, gateway: false },
      }).states,
    ).toEqual([]);
  });

  it('given the derived snapshot, when it is fed straight into can(), then the two halves fit together without a translation step', () => {
    const snapshot = deriveSystemStates({
      previewToken: false,
      maintenanceMode: false,
      health: { cloudinary: true },
    });
    expect(can('OWNER_CONSOLE', 'media.write', snapshot.states, snapshot.degraded)).toBe(false);
    expect(can('OWNER_CONSOLE', 'catalogue.write', snapshot.states, snapshot.degraded)).toBe(true);
  });
});

describe('the closed vocabularies (§24.1.2)', () => {
  it('given the actor modes, when they are enumerated, then there are exactly eight and no NORMAL/PREVIEW/MAINTENANCE among them', () => {
    expect(ACTOR_MODES).toHaveLength(8);
    for (const state of SYSTEM_STATES) {
      expect(ACTOR_MODES).not.toContain(state);
    }
  });

  it('given the system states, when they are enumerated, then there are exactly three and no NORMAL', () => {
    expect(SYSTEM_STATES).toEqual(['PREVIEW', 'MAINTENANCE', 'DEGRADED']);
    expect(SYSTEM_STATES).not.toContain('NORMAL');
  });

  it('given the fail-closed default, when it is read, then every dependency is assumed down (§24.1.3 — never fail open)', () => {
    expect(DEGRADED_DEPENDENCY_UNKNOWN).toEqual({
      cloudinary: true,
      sanity: true,
      gateway: true,
    });
  });
});
