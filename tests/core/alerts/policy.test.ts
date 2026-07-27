import {
  ALERT_TYPES,
  channelsFor,
  dedupeKey,
  isThrottled,
  throttleFor,
  type AlertType,
} from '@repo/core/alerts';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33d — the alert policy, pure (canon §7.18.1 AL-04, SEC-252). Asserted over EVERY enum member
 * (not a hand-picked list) so a ninth type or a mis-mapped channel is caught by construction.
 */

const PHONE_CALL_TYPES = new Set<AlertType>([
  'NEW_DEVICE_SIGNIN',
  'RECOVERY_CODE_USED',
  'KILL_SWITCH_USED',
  'FAILED_ADMIN_LOGIN_BURST',
]);

describe('channelsFor — the AL-04 channel map, over every type', () => {
  it('EMAIL for all eight; PHONE_CALL for exactly the four, and no other', () => {
    for (const type of ALERT_TYPES) {
      const channels = channelsFor(type);
      expect(channels, type).toContain('EMAIL');
      expect(channels.includes('PHONE_CALL'), type).toBe(PHONE_CALL_TYPES.has(type));
    }
  });
});

describe('throttleFor / isThrottled — over every type', () => {
  const NOW = new Date('2026-07-25T12:00:00.000Z');
  const kinds: Record<AlertType, string> = {
    PRICE_CHANGE: 'NONE',
    REFUND: 'NONE',
    NEW_DEVICE_SIGNIN: 'NONE',
    KILL_SWITCH_USED: 'NEVER',
    RECOVERY_CODE_USED: 'NEVER',
    DELETION: 'WINDOW',
    FAILED_ADMIN_LOGIN_BURST: 'WINDOW',
    PAYOUT_DRIFT: 'PER_RUN',
  };

  it('every type has the canon throttle kind', () => {
    for (const type of ALERT_TYPES) {
      expect(throttleFor(type).kind, type).toBe(kinds[type]);
    }
  });

  it('NONE and NEVER are never suppressed, even with a just-emitted sibling', () => {
    const justNow = new Date(NOW.getTime() - 1);
    for (const type of ALERT_TYPES) {
      if (kinds[type] === 'NONE' || kinds[type] === 'NEVER') {
        expect(isThrottled(type, justNow, NOW), type).toBe(false);
      }
    }
  });

  it('the two "someone is inside your studio" alerts are NEVER throttled', () => {
    const oneSecondAgo = new Date(NOW.getTime() - 1000);
    expect(isThrottled('KILL_SWITCH_USED', oneSecondAgo, NOW)).toBe(false);
    expect(isThrottled('RECOVERY_CODE_USED', oneSecondAgo, NOW)).toBe(false);
  });

  it('DELETION batches per 5 minutes (injected clock, not sleep)', () => {
    const emitted = new Date(NOW.getTime() - 4 * 60_000); // 4 min ago — inside the window
    expect(isThrottled('DELETION', emitted, NOW)).toBe(true);
    const stale = new Date(NOW.getTime() - 6 * 60_000); // 6 min ago — window passed
    expect(isThrottled('DELETION', stale, NOW)).toBe(false);
    expect(isThrottled('DELETION', null, NOW)).toBe(false); // first ever
  });

  it('FAILED_ADMIN_LOGIN_BURST once per hour', () => {
    expect(isThrottled('FAILED_ADMIN_LOGIN_BURST', new Date(NOW.getTime() - 59 * 60_000), NOW)).toBe(true);
    expect(isThrottled('FAILED_ADMIN_LOGIN_BURST', new Date(NOW.getTime() - 61 * 60_000), NOW)).toBe(false);
  });

  it('PAYOUT_DRIFT at most once per run — suppressed after the first', () => {
    expect(isThrottled('PAYOUT_DRIFT', null, NOW)).toBe(false); // first this run
    expect(isThrottled('PAYOUT_DRIFT', new Date(NOW.getTime() - 999_999), NOW)).toBe(true); // already ran
  });
});

describe('dedupeKey — SEC-252 (type, entityId, channel, minute)', () => {
  const at = new Date('2026-07-25T12:00:30.000Z');

  it('is identical for two emissions in the same minute on the same channel/entity', () => {
    const a = dedupeKey({ type: 'DELETION', entityId: 'p1', channel: 'EMAIL', at });
    const b = dedupeKey({ type: 'DELETION', entityId: 'p1', channel: 'EMAIL', at: new Date(at.getTime() + 15_000) });
    expect(a).toBe(b);
  });

  it('differs by channel — so 31d\'s two-row recovery alert is not collapsed', () => {
    const email = dedupeKey({ type: 'RECOVERY_CODE_USED', entityId: 'a1', channel: 'EMAIL', at });
    const phone = dedupeKey({ type: 'RECOVERY_CODE_USED', entityId: 'a1', channel: 'PHONE_CALL', at });
    expect(email).not.toBe(phone);
  });

  it('differs by minute, and collapses a null entityId to "none"', () => {
    const now = dedupeKey({ type: 'FAILED_ADMIN_LOGIN_BURST', entityId: null, channel: 'EMAIL', at });
    const nextMinute = dedupeKey({
      type: 'FAILED_ADMIN_LOGIN_BURST',
      entityId: null,
      channel: 'EMAIL',
      at: new Date(at.getTime() + 60_000),
    });
    expect(now).toContain(':none:');
    expect(now).not.toBe(nextMinute);
  });
});
