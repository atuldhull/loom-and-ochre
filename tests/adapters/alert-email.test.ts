import type { AlertDeliveryEvent, AlertView } from '@repo/core/alerts';
import { createAlertEmailPort, isAlertEmailConfigured } from '@repo/adapter-resend/alert-email';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33e §2.1 — the Resend EMAIL AlertPort. A fake `fetch` captures the request, so to/from/no
 * List-Unsubscribe and the throw-on-failure are proven without a real Resend account.
 */

const EVENT: AlertDeliveryEvent = {
  alertEventId: 'evt-1',
  type: 'NEW_DEVICE_SIGNIN',
  channel: 'EMAIL',
  payloadJson: {},
  createdAt: new Date('2026-07-25T09:00:00.000Z'),
};

const VIEW: AlertView = { type: 'NEW_DEVICE_SIGNIN', device: 'Safari on iPhone', when: 'just now' };

type Captured = { url: RequestInfo | URL; init: RequestInit };

/** A fake `fetch` that captures the request (typed) and returns a 200. */
function okFetch(sink?: { current: Captured | null }) {
  return ((url: RequestInfo | URL, init?: RequestInit) => {
    if (sink) sink.current = { url, init: init ?? {} };
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'resend-1' }) } as unknown as Response);
  }) as typeof fetch;
}

const CONFIG = {
  apiKey: 'test-key',
  from: 'alerts@alerts.example',
  to: 'owner@other-provider.example',
  adminBaseUrl: 'https://console.example',
  compose: () => Promise.resolve(VIEW),
};

describe('createAlertEmailPort', () => {
  it('sends to ADMIN_ALERT_EMAIL, from the alerts identity, with NO List-Unsubscribe header', async () => {
    const sink: { current: Captured | null } = { current: null };
    const port = createAlertEmailPort({ ...CONFIG, fetchImpl: okFetch(sink) });

    await port.deliver(EVENT, 'EMAIL');

    expect(sink.current).not.toBeNull();
    const captured = sink.current!;
    expect(captured.url).toBe('https://api.resend.com/emails');
    const bodyText = captured.init.body as string;
    const body = JSON.parse(bodyText) as { from: string; to: string[]; subject: string; text: string };
    expect(body.from).toBe('alerts@alerts.example');
    expect(body.to).toEqual(['owner@other-provider.example']);
    expect(body.subject.length).toBeGreaterThan(0);
    // NOT marketing: no unsubscribe header/field anywhere in the request.
    const headers = (captured.init.headers ?? {}) as Record<string, string>;
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain('list-unsubscribe');
    expect(bodyText.toLowerCase()).not.toContain('unsubscribe');
  });

  it('THROWS on a non-ok response so the dispatcher retries', async () => {
    const fetchImpl = (() => Promise.resolve({ ok: false, status: 500 } as unknown as Response)) as typeof fetch;
    const port = createAlertEmailPort({ ...CONFIG, fetchImpl });
    await expect(port.deliver(EVENT, 'EMAIL')).rejects.toThrow();
  });

  it('SKIPS (no send) when the composer cannot build a view', async () => {
    let called = false;
    const fetchImpl = (() => {
      called = true;
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'x' }) } as unknown as Response);
    }) as typeof fetch;
    const port = createAlertEmailPort({ ...CONFIG, compose: () => Promise.resolve(null), fetchImpl });
    await port.deliver(EVENT, 'EMAIL');
    expect(called).toBe(false);
  });

  it('isAlertEmailConfigured is false on the unconfigured defaults', () => {
    expect(isAlertEmailConfigured({ apiKey: 'unconfigured', from: 'unconfigured', to: 'unconfigured' })).toBe(false);
    expect(isAlertEmailConfigured({ apiKey: 'k', from: 'a@b', to: 'c@d' })).toBe(true);
  });
});
