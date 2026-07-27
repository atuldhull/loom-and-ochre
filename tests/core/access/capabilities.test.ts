import { describe, expect, it } from 'vitest';

import type { Capability } from '../../../packages/core/src/access/capabilities';
import {
  can,
  CAPABILITIES,
  UNMAPPED_ACTIONS,
} from '../../../packages/core/src/access/capabilities';
import type {
  ActorMode,
  DependencyName,
  SystemState,
  SystemStates,
} from '../../../packages/core/src/access/modes';
import { ACTOR_MODES, SYSTEM_STATES } from '../../../packages/core/src/access/modes';

/**
 * PRD §24.1.4 — the capability matrix, asserted by running it over EVERY
 * `ActorMode × Capability × SystemStates` combination.
 *
 * The expectations below are an INDEPENDENT transcription of §24.1.4: they are written as data
 * here and compared against the implementation's own table, so a typo has to be made twice, in
 * two files, to pass. Pure unit tests — no DB, no mock of a DB, no network.
 */

/** Which modes hold each capability when nothing unusual is happening (§24.1.4, deny wins). */
const EXPECTED_MODES: Record<Capability, readonly ActorMode[]> = {
  'catalogue.write': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'catalogue.publish': ['OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_EDITOR'],
  'catalogue.delete': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'catalogue.relist': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'price.write': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'inventory.write': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'media.write': ['OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_EDITOR'],
  'media.delete': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'orders.write': ['OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_FULFILMENT'],
  'orders.cancel': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'payments.write': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'payments.refund': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'commissions.write': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'reviews.write': ['OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_EDITOR', 'STAFF_SUPPORT'],
  'enquiries.write': ['CUSTOMER', 'OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_SUPPORT'],
  'content.write': ['OWNER_CONSOLE', 'OWNER_STUDIO'],
  'settings.write': ['OWNER_CONSOLE'],
  'marketing.send': ['OWNER_CONSOLE'],
  'security.write': ['OWNER_CONSOLE'],
  // Phase 33f (X-24-01) — the kill switch, Console only (SM-11).
  'security.lock': ['OWNER_CONSOLE'],
  'security.unlock': ['OWNER_CONSOLE'],
};

/**
 * The MNT column: the three security capabilities survive a maintenance window — `security.write`
 * (G7/G8/G12) and, phase 33f, `security.lock`/`security.unlock` (the panic button and the door back
 * in must work in every state; §24.1.3, X-24-01).
 */
const ALLOWED_IN_MAINTENANCE: readonly Capability[] = [
  'security.write',
  'security.lock',
  'security.unlock',
];

/** The DEG column, per dependency (canon §13.9). Everything else survives a degraded system. */
const DEPENDS_ON: Partial<Record<Capability, DependencyName>> = {
  'media.write': 'cloudinary',
  'content.write': 'sanity',
  'payments.write': 'gateway',
};

/** All 8 subsets of the three composable system states, `[]` (normal) included. */
function allStateCombinations(): readonly SystemStates[] {
  const out: SystemStates[] = [];
  for (let mask = 0; mask < 1 << SYSTEM_STATES.length; mask += 1) {
    const states: SystemState[] = [];
    SYSTEM_STATES.forEach((state, index) => {
      if ((mask & (1 << index)) !== 0) states.push(state);
    });
    out.push(states);
  }
  return out;
}

/** The independent expectation, recomputed from the data above rather than from the source. */
function expectedCan(
  mode: ActorMode,
  capability: Capability,
  states: SystemStates,
  down: readonly DependencyName[],
): boolean {
  if (!EXPECTED_MODES[capability].includes(mode)) return false;
  if (states.includes('PREVIEW')) return false;
  if (states.includes('MAINTENANCE') && !ALLOWED_IN_MAINTENANCE.includes(capability)) return false;
  if (states.includes('DEGRADED')) {
    const dependency = DEPENDS_ON[capability];
    if (dependency !== undefined && down.includes(dependency)) return false;
  }
  return true;
}

const ALL_DOWN: readonly DependencyName[] = ['cloudinary', 'sanity', 'gateway'];

describe('the capability union (§24.1.4, FR-MODE-001)', () => {
  it('given the closed union, when it is enumerated, then it holds exactly the twenty-one capabilities (the nineteen §24.2.3 prints + the two X-24-01 kill-switch capabilities, phase 33f)', () => {
    expect([...CAPABILITIES].sort()).toEqual(
      [
        'catalogue.delete',
        'catalogue.publish',
        'catalogue.relist',
        'catalogue.write',
        'commissions.write',
        'content.write',
        'enquiries.write',
        'inventory.write',
        'marketing.send',
        'media.delete',
        'media.write',
        'orders.cancel',
        'orders.write',
        'payments.refund',
        'payments.write',
        'price.write',
        'reviews.write',
        'security.lock',
        'security.unlock',
        'security.write',
        'settings.write',
      ].sort(),
    );
    expect(CAPABILITIES).toHaveLength(21);
  });

  it('given the §24.1.4 rows that carry no printed capability, when they are listed, then they are recorded as gaps and granted to nobody', () => {
    expect(UNMAPPED_ACTIONS.length).toBeGreaterThan(0);
    for (const entry of UNMAPPED_ACTIONS) {
      expect(CAPABILITIES).not.toContain(entry);
    }
  });
});

describe('can() over every mode × every capability × every system-state combination (§24.1.4)', () => {
  const combinations = allStateCombinations();

  it('given all 8 system-state combinations, when they are enumerated, then MAINTENANCE ∧ DEGRADED is among them (they compose — FR-MODE-003)', () => {
    expect(combinations).toHaveLength(8);
    expect(
      combinations.some((states) => states.includes('MAINTENANCE') && states.includes('DEGRADED')),
    ).toBe(true);
  });

  for (const mode of ACTOR_MODES) {
    it(`given the mode ${mode}, when every capability is checked in every system-state combination, then every answer matches the transcribed §24.1.4 row`, () => {
      const mismatches: string[] = [];
      for (const capability of CAPABILITIES) {
        for (const states of combinations) {
          // Everything down: the strictest DEGRADED there is.
          const actualAllDown = can(mode, capability, states, {
            cloudinary: true,
            sanity: true,
            gateway: true,
          });
          const expectedAllDown = expectedCan(mode, capability, states, ALL_DOWN);
          if (actualAllDown !== expectedAllDown) {
            mismatches.push(
              `${mode} × ${capability} × [${states.join(',')}] (all vendors down): got ${actualAllDown}, expected ${expectedAllDown}`,
            );
          }

          // Nothing down: DEGRADED is declared but no dependency is actually failing.
          const actualNoneDown = can(mode, capability, states, {});
          const expectedNoneDown = expectedCan(mode, capability, states, []);
          if (actualNoneDown !== expectedNoneDown) {
            mismatches.push(
              `${mode} × ${capability} × [${states.join(',')}] (no vendor down): got ${actualNoneDown}, expected ${expectedNoneDown}`,
            );
          }
        }
      }
      expect(mismatches).toEqual([]);
    });
  }
});

describe('default deny (§24.1.0, FR-MODE-001, AC 1)', () => {
  it('given every mode, when a capability it was not granted is checked with nothing unusual happening, then the answer is false', () => {
    const leaks: string[] = [];
    for (const mode of ACTOR_MODES) {
      for (const capability of CAPABILITIES) {
        if (EXPECTED_MODES[capability].includes(mode)) continue;
        if (can(mode, capability, [])) leaks.push(`${mode} leaked ${capability}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('given VISITOR and GUEST, when every capability is checked in every state combination, then not one is held', () => {
    for (const mode of ['VISITOR', 'GUEST'] as const) {
      for (const capability of CAPABILITIES) {
        for (const states of allStateCombinations()) {
          expect(can(mode, capability, states)).toBe(false);
        }
      }
    }
  });

  it('given a capability id that is not in the closed union, when it is forced through can(), then the answer is false — there is no permissive fallback', () => {
    // A forged payload is the whole threat model here (SEC-ADM-20): the id arrives as a string.
    const forged = 'catalogue.nuke' as unknown as Capability;
    expect(can('OWNER_CONSOLE', forged, [])).toBe(false);
  });

  it('given a mode id that is not in the closed union, when it is forced through can(), then the answer is false', () => {
    const forged = 'SUPERUSER' as unknown as ActorMode;
    expect(can(forged, 'catalogue.write', [])).toBe(false);
  });
});

describe('MAINTENANCE denies the OWNER too (E-7, AC 2)', () => {
  for (const mode of ['OWNER_CONSOLE', 'OWNER_STUDIO'] as const) {
    it(`given ${mode} with everything else healthy, when a catalogue write is attempted during MAINTENANCE, then it is denied — a read-only window that is not read-only for the owner is not a window`, () => {
      expect(can(mode, 'catalogue.write', [])).toBe(true);
      expect(can(mode, 'catalogue.write', ['MAINTENANCE'])).toBe(false);
    });

    it(`given ${mode} during MAINTENANCE, when every capability is checked, then only security.write survives (§24.1.3 — toggle it off, revoke a session)`, () => {
      for (const capability of CAPABILITIES) {
        const expected =
          mode === 'OWNER_CONSOLE' && ALLOWED_IN_MAINTENANCE.includes(capability) ? true : false;
        expect(can(mode, capability, ['MAINTENANCE'])).toBe(expected);
      }
    });
  }

  it('given OWNER_CONSOLE during MAINTENANCE, when a price change and a refund are attempted, then both are denied', () => {
    expect(can('OWNER_CONSOLE', 'price.write', ['MAINTENANCE'])).toBe(false);
    expect(can('OWNER_CONSOLE', 'payments.refund', ['MAINTENANCE'])).toBe(false);
  });
});

describe('MAINTENANCE and DEGRADED compose — deny wins (FR-MODE-003, AC 3)', () => {
  it('given both states at once, when the call is written, then the signature expresses it (a scalar SystemState could not)', () => {
    const both: SystemStates = ['MAINTENANCE', 'DEGRADED'];
    expect(both).toHaveLength(2);
    expect(can('OWNER_CONSOLE', 'catalogue.write', both, { cloudinary: true })).toBe(false);
  });

  it('given MAINTENANCE ∧ DEGRADED with only Cloudinary down, when security.write is checked, then MAINTENANCE permits it and DEGRADED does not touch it', () => {
    expect(
      can('OWNER_CONSOLE', 'security.write', ['MAINTENANCE', 'DEGRADED'], { cloudinary: true }),
    ).toBe(true);
  });

  it('given MAINTENANCE ∧ DEGRADED, when a capability allowed under MAINTENANCE depends on a downed vendor, then DEGRADED still denies it — the intersection, not the union', () => {
    // Proven on the general rule rather than on a lucky row: media.write is denied by BOTH.
    expect(can('OWNER_CONSOLE', 'media.write', ['MAINTENANCE'], {})).toBe(false);
    expect(can('OWNER_CONSOLE', 'media.write', ['DEGRADED'], { cloudinary: true })).toBe(false);
    expect(
      can('OWNER_CONSOLE', 'media.write', ['MAINTENANCE', 'DEGRADED'], { cloudinary: true }),
    ).toBe(false);
  });

  it('given PREVIEW composed with anything, when any capability is checked, then it is denied — preview is for looking, not writing', () => {
    for (const capability of CAPABILITIES) {
      expect(can('OWNER_CONSOLE', capability, ['PREVIEW'])).toBe(false);
      expect(can('OWNER_CONSOLE', capability, ['PREVIEW', 'MAINTENANCE', 'DEGRADED'])).toBe(false);
    }
  });
});

describe('DEGRADED is per-dependency (canon §13.9, AC 4)', () => {
  it('given Cloudinary down and everything else healthy, when the owner uploads media, then it is denied; when she edits the catalogue, then it is ALLOWED', () => {
    const cloudinaryDown = { cloudinary: true, sanity: false, gateway: false };
    expect(can('OWNER_CONSOLE', 'media.write', ['DEGRADED'], cloudinaryDown)).toBe(false);
    expect(can('OWNER_CONSOLE', 'catalogue.write', ['DEGRADED'], cloudinaryDown)).toBe(true);
    expect(can('OWNER_CONSOLE', 'content.write', ['DEGRADED'], cloudinaryDown)).toBe(true);
    expect(can('OWNER_CONSOLE', 'payments.write', ['DEGRADED'], cloudinaryDown)).toBe(true);
  });

  it('given Sanity down, when content editing is attempted, then it is denied and commerce editing still works (§24.1.3)', () => {
    const sanityDown = { sanity: true };
    expect(can('OWNER_CONSOLE', 'content.write', ['DEGRADED'], sanityDown)).toBe(false);
    expect(can('OWNER_CONSOLE', 'catalogue.write', ['DEGRADED'], sanityDown)).toBe(true);
    expect(can('OWNER_CONSOLE', 'media.write', ['DEGRADED'], sanityDown)).toBe(true);
  });

  it('given a gateway down, when a capture is attempted, then it is denied; when a REFUND is attempted, then it is allowed — D9 queues, it does not fail (DM-11)', () => {
    const gatewayDown = { gateway: true };
    expect(can('OWNER_CONSOLE', 'payments.write', ['DEGRADED'], gatewayDown)).toBe(false);
    expect(can('OWNER_CONSOLE', 'payments.refund', ['DEGRADED'], gatewayDown)).toBe(true);
  });

  it('given DEGRADED declared with NO dependency named, when a vendor-bound capability is checked, then it is denied — we never fail open on an authorisation check (§24.1.3, OWASP A10)', () => {
    expect(can('OWNER_CONSOLE', 'media.write', ['DEGRADED'])).toBe(false);
    expect(can('OWNER_CONSOLE', 'content.write', ['DEGRADED'])).toBe(false);
    expect(can('OWNER_CONSOLE', 'payments.write', ['DEGRADED'])).toBe(false);
    // …and a capability that depends on nobody is untouched by the unknown.
    expect(can('OWNER_CONSOLE', 'catalogue.write', ['DEGRADED'])).toBe(true);
  });

  it('given a dependency reported healthy rather than absent, when a vendor-bound capability is checked, then it is allowed', () => {
    expect(can('OWNER_CONSOLE', 'media.write', ['DEGRADED'], { cloudinary: false })).toBe(true);
  });
});

describe('the owner surfaces (SM-11) and the dormant staff columns (P5, AC 7)', () => {
  it('given OWNER_STUDIO, when its capability set is computed, then it is a STRICT SUBSET of the Console set — never a superset, never a different set', () => {
    const consoleSet = CAPABILITIES.filter((capability) => can('OWNER_CONSOLE', capability, []));
    const studioSet = CAPABILITIES.filter((capability) => can('OWNER_STUDIO', capability, []));
    // 19 §24.2.3 rows + the two X-24-01 kill-switch capabilities (both Console-only, phase 33f).
    expect(consoleSet).toHaveLength(21);
    for (const capability of studioSet) expect(consoleSet).toContain(capability);
    expect(studioSet.length).toBeLessThan(consoleSet.length);
  });

  it('given OWNER_STUDIO, when the Console-only capabilities are checked, then settings, marketing and security are denied (SM-11)', () => {
    expect(can('OWNER_STUDIO', 'settings.write', [])).toBe(false);
    expect(can('OWNER_STUDIO', 'marketing.send', [])).toBe(false);
    expect(can('OWNER_STUDIO', 'security.write', [])).toBe(false);
  });

  const STAFF_COLUMNS: Record<
    'STAFF_EDITOR' | 'STAFF_FULFILMENT' | 'STAFF_SUPPORT',
    readonly Capability[]
  > = {
    STAFF_EDITOR: ['catalogue.publish', 'media.write', 'reviews.write'],
    STAFF_FULFILMENT: ['orders.write'],
    STAFF_SUPPORT: ['reviews.write', 'enquiries.write'],
  };

  for (const [mode, held] of Object.entries(STAFF_COLUMNS)) {
    it(`given the dormant ${mode} column, when every capability is checked, then exactly the transcribed §24.1.4 set is held`, () => {
      const actual = CAPABILITIES.filter((capability) =>
        can(mode as ActorMode, capability, []),
      ).sort();
      expect(actual).toEqual([...held].sort());
    });
  }

  it('given every staff mode, when a price change, a refund, a deletion or a settings change is attempted, then all four are denied (the NEVER row of the staff dossier)', () => {
    for (const mode of ['STAFF_EDITOR', 'STAFF_FULFILMENT', 'STAFF_SUPPORT'] as const) {
      expect(can(mode, 'price.write', [])).toBe(false);
      expect(can(mode, 'payments.refund', [])).toBe(false);
      expect(can(mode, 'catalogue.delete', [])).toBe(false);
      expect(can(mode, 'media.delete', [])).toBe(false);
      expect(can(mode, 'settings.write', [])).toBe(false);
      expect(can(mode, 'security.write', [])).toBe(false);
    }
  });

  it('given CUSTOMER, when every capability is checked, then only enquiries.write is held (F12, own records only — the O is enforced in 32c)', () => {
    const held = CAPABILITIES.filter((capability) => can('CUSTOMER', capability, []));
    expect(held).toEqual(['enquiries.write']);
  });
});
