import { deriveSystemStates } from '@repo/core/access';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import {
  AdminActionDeniedError,
  OPAQUE_DENIAL_CODE,
  type AdminContext,
} from '../../apps/console/src/actions/_guard';
import {
  defineQuery,
  type DefineQueryDeps,
  type QueryDefinition,
} from '../../apps/console/src/actions/_kernel/define-query';

/**
 * Phase 33b §2.3 — the READ wrapper. Injected seams (no DB, no Redis): the prologue runs
 * session → mode → capability → strict schema → rate-limit IN THAT ORDER, and the handler runs only
 * when every one passes. A query has no transaction dependency at all, so "writes nothing" is true
 * by construction — the real zero-rows proof is the preview integration test.
 */

const REQUEST = { origin: 'https://console.example', cookieHeader: 'x', ip: '203.0.113.9', userAgent: 'test' };

/** A fully-authenticated owner — google + passkey → deriveMode yields OWNER_CONSOLE, which holds price.write. */
const OWNER: AdminContext = {
  adminUserId: 'admin-1',
  sessionId: 'session-1',
  role: 'OWNER',
  ip: '203.0.113.9',
  userAgent: 'test',
  mode: 'CONSOLE',
  factors: { google: true, passkey: true, stepUpAt: {} },
  subjectType: 'ADMIN',
};

const NORMAL_STATES = () => deriveSystemStates({ previewToken: false, maintenanceMode: false, health: {} });
const MAINTENANCE = () => deriveSystemStates({ previewToken: false, maintenanceMode: true, health: {} });

/** A trivial read whose handler records that it ran and echoes the parsed input. */
function makeQuery() {
  const ran: string[] = [];
  const definition: QueryDefinition<{ x: string }, { echoed: string }> = {
    id: 'test.previewSomething',
    capability: 'price.write',
    schema: z.object({ x: z.string() }).strict(),
    handler: (_ctx, input) => {
      ran.push(input.x);
      return Promise.resolve({ echoed: input.x });
    },
  };
  return { definition, ran };
}

function deps(overrides: Partial<DefineQueryDeps>): Partial<DefineQueryDeps> {
  return {
    assertAdminAction: () => Promise.resolve(OWNER),
    now: () => new Date('2026-07-24T10:00:00.000Z'),
    systemStates: NORMAL_STATES,
    checkQueryLimit: () => Promise.resolve('ALLOW'),
    ...overrides,
  };
}

describe('defineQuery — the read prologue', () => {
  it('runs the handler and returns its data when session, capability, schema and limit all pass', async () => {
    const { definition, ran } = makeQuery();
    const run = defineQuery(definition, deps({}));

    const result = await run({ x: 'hello' }, REQUEST);
    expect(result).toEqual({ ok: true, data: { echoed: 'hello' } });
    expect(ran).toEqual(['hello']);
  });

  it('a gate denial is the opaque NOT_PERMITTED, and the handler never runs', async () => {
    const { definition, ran } = makeQuery();
    const run = defineQuery(
      definition,
      deps({
        assertAdminAction: () =>
          Promise.reject(new AdminActionDeniedError({ error: OPAQUE_DENIAL_CODE }, 'nope')),
      }),
    );

    const result = await run({ x: 'hello' }, REQUEST);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
    expect(ran).toEqual([]);
  });

  it('the capability is enforced server-side — deny wins (MAINTENANCE blocks price.write)', async () => {
    const { definition, ran } = makeQuery();
    const run = defineQuery(definition, deps({ systemStates: MAINTENANCE }));

    const result = await run({ x: 'hello' }, REQUEST);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
    expect(ran).toEqual([]);
  });

  it('capability precedes the schema — a denied read with bad input is NOT_PERMITTED, not INVALID_INPUT', async () => {
    const { definition } = makeQuery();
    const run = defineQuery(definition, deps({ systemStates: MAINTENANCE }));
    const result = await run({ nonsense: true }, REQUEST);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
  });

  it('an unknown key is rejected by the strict schema (INVALID_INPUT), and the handler never runs', async () => {
    const { definition, ran } = makeQuery();
    const run = defineQuery(definition, deps({}));
    const result = await run({ x: 'ok', extra: 'nope' }, REQUEST);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
    expect(ran).toEqual([]);
  });

  it('the read-path limiter bounds the oracle — DENY is RATE_LIMITED, and the handler never runs', async () => {
    const { definition, ran } = makeQuery();
    const run = defineQuery(definition, deps({ checkQueryLimit: () => Promise.resolve('DENY') }));
    const result = await run({ x: 'hello' }, REQUEST);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('RATE_LIMITED');
    expect(ran).toEqual([]);
  });

  it('the schema precedes the limiter — bad input with the limit exhausted is INVALID_INPUT', async () => {
    const { definition } = makeQuery();
    const run = defineQuery(definition, deps({ checkQueryLimit: () => Promise.resolve('DENY') }));
    const result = await run({ bad: 1 }, REQUEST);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
  });
});
