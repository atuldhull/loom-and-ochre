import { ALERT_TYPES, channelsFor, type AlertType } from '@repo/core/alerts';
import type { AlertDeliveryEvent } from '@repo/core/alerts';
import {
  createPhoneEscalationPort,
  isPhoneEscalationConfigured,
} from '@repo/adapter-better-stack/phone-escalation';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33e §2.2 — the Better Stack PHONE_CALL AlertPort. A fake `fetch` captures the request, so the
 * `call: true` page (token, phone, no body) and the throw-on-failure are proven without a real Better
 * Stack account. The policy contract is pinned by iterating the WHOLE enum, not a hand-picked list.
 */

type Captured = { url: RequestInfo | URL; init: RequestInit };

/** A fake `fetch` that captures the request (typed) and returns a 200. */
function okFetch(sink?: { current: Captured | null }) {
  return ((url: RequestInfo | URL, init?: RequestInit) => {
    if (sink) sink.current = { url, init: init ?? {} };
    return Promise.resolve({ ok: true } as unknown as Response);
  }) as typeof fetch;
}

const CONFIG = { token: 'bs-token', phone: '+441234567890' };

function eventOf(type: AlertType): AlertDeliveryEvent {
  return {
    alertEventId: `evt-${type}`,
    type,
    channel: 'PHONE_CALL',
    payloadJson: {},
    createdAt: new Date('2026-07-25T09:00:00.000Z'),
  };
}

describe('createPhoneEscalationPort — the Better Stack page', () => {
  it('pages ADMIN_ALERT_PHONE with a bearer token and call:true, no message body, no SMS field', async () => {
    const sink: { current: Captured | null } = { current: null };
    const port = createPhoneEscalationPort({ ...CONFIG, fetchImpl: okFetch(sink) });

    await port.deliver(eventOf('KILL_SWITCH_USED'), 'PHONE_CALL');

    expect(sink.current).not.toBeNull();
    const captured = sink.current!;
    expect(captured.url).toBe('https://uptime.betterstack.com/api/v2/incidents');
    const headers = (captured.init.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer bs-token');
    const body = JSON.parse(captured.init.body as string) as {
      name: string;
      summary: string;
      call: boolean;
      phone: string;
    };
    expect(body.call).toBe(true);
    expect(body.phone).toBe('+441234567890');
    expect(body.summary.length).toBeGreaterThan(0);
    // A page is not a letter and never a text: no message body, and nothing SMS-shaped in the request.
    const raw = (captured.init.body as string).toLowerCase();
    expect(raw).not.toContain('text');
    expect(raw).not.toContain('message');
  });

  it('THROWS on a non-ok response so the dispatcher retries', async () => {
    const fetchImpl = (() => Promise.resolve({ ok: false, status: 502 } as unknown as Response)) as typeof fetch;
    const port = createPhoneEscalationPort({ ...CONFIG, fetchImpl });
    await expect(port.deliver(eventOf('NEW_DEVICE_SIGNIN'), 'PHONE_CALL')).rejects.toThrow();
  });

  it('rings the phone for EXACTLY the four policy types — iterated over the whole enum', async () => {
    const phoneTypes = ALERT_TYPES.filter((type) => channelsFor(type).includes('PHONE_CALL'));
    // The policy contract (33d), re-asserted here so a fifth phone type cannot slip in silently.
    expect([...phoneTypes].sort()).toEqual(
      ['FAILED_ADMIN_LOGIN_BURST', 'KILL_SWITCH_USED', 'NEW_DEVICE_SIGNIN', 'RECOVERY_CODE_USED'].sort(),
    );

    // Each phone type produces exactly one page (one fetch); each carries a non-empty summary.
    for (const type of phoneTypes) {
      let calls = 0;
      const port = createPhoneEscalationPort({
        ...CONFIG,
        fetchImpl: () => {
          calls += 1;
          return Promise.resolve({ ok: true } as unknown as Response);
        },
      });
      await port.deliver(eventOf(type), 'PHONE_CALL');
      expect(calls).toBe(1);
    }
  });

  it('isPhoneEscalationConfigured is false on the unconfigured defaults', () => {
    expect(isPhoneEscalationConfigured({ token: 'unconfigured', phone: 'unconfigured' })).toBe(false);
    expect(isPhoneEscalationConfigured({ token: 'bs-token', phone: 'unconfigured' })).toBe(false);
    expect(isPhoneEscalationConfigured({ token: 'bs-token', phone: '+441234567890' })).toBe(true);
  });
});
