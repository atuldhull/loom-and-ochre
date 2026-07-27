import { money } from '@repo/core';
import { ALERT_TYPES, renderAlertEmail, type AlertType, type AlertView } from '@repo/core/alerts';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33e — the eight PLAIN-TEXT alert messages (canon ADM-136, SEC-241, SEC-250). Pure renderers;
 * the admin base URL is injected. (Disk-wins deviation: plain text, not React Email — see the module
 * header.)
 */

const ADMIN = 'https://console.example';
const inr = (minor: bigint) => money(minor, 'INR');

/** A realistic view per type, so every enum member can be rendered and iterated. */
function viewFor(type: AlertType): AlertView {
  switch (type) {
    case 'PRICE_CHANGE':
      return {
        type,
        outcome: 'DONE',
        productLabel: 'Indigo Fields No. 7',
        oldPrice: inr(8_400_000n),
        newPrice: inr(840_000n),
        deltaSentence: '₹84,000 → ₹8,400. That is a decrease of ₹75,600 (−90%).',
        actor: 'Preeti',
        surface: 'CONSOLE',
        device: 'Chrome on macOS (203.0.113.7)',
        auditId: 'audit-abc',
      };
    case 'DELETION':
      return { type, entityLabel: 'Indigo Fields No. 7', actor: 'Preeti', device: 'Chrome on macOS', auditId: 'audit-del' };
    case 'REFUND':
      return { type, orderLabel: 'Order LO-1042', amount: inr(840_000n), actor: 'Preeti', orderId: 'order-1042' };
    case 'NEW_DEVICE_SIGNIN':
      return { type, device: 'Safari on iPhone (198.51.100.4)', when: 'just now' };
    case 'PAYOUT_DRIFT':
      return { type, summary: '₹1,200 short on the 24 Jul payout' };
    case 'FAILED_ADMIN_LOGIN_BURST':
      return { type, attempts: 7, device: 'unknown (203.0.113.9)' };
    case 'RECOVERY_CODE_USED':
      return { type, device: 'Firefox on Windows (203.0.113.2)', when: '2 minutes ago' };
    case 'KILL_SWITCH_USED':
      return { type, outcome: 'LOCKED', actor: 'Preeti', when: 'just now', device: 'Chrome on macOS' };
  }
}

describe('renderAlertEmail — every type renders with real copy (AC 1)', () => {
  it('produces a non-empty subject and body for all eight', () => {
    for (const type of ALERT_TYPES) {
      const rendered = renderAlertEmail(viewFor(type), ADMIN);
      expect(rendered.subject.length, type).toBeGreaterThan(0);
      expect(rendered.text.length, type).toBeGreaterThan(0);
      expect(rendered.text, type).not.toContain('lorem');
    }
  });
});

describe('the lock line and the reversal link (ADM-136, AC 2)', () => {
  it('every alert carries the Lock the studio line', () => {
    for (const type of ALERT_TYPES) {
      const { text } = renderAlertEmail(viewFor(type), ADMIN);
      expect(text, type).toContain(`Lock the studio: ${ADMIN}/security/lock`);
    }
  });

  it('REFUND offers "Open the order" and NO undo — the money has moved', () => {
    const { text } = renderAlertEmail(viewFor('REFUND'), ADMIN);
    expect(text).toContain(`Open the order: ${ADMIN}/orders/order-1042`);
    expect(text).not.toContain('/undo');
  });

  it('PRICE_CHANGE and DELETION carry a reversal link', () => {
    expect(renderAlertEmail(viewFor('PRICE_CHANGE'), ADMIN).text).toContain(`${ADMIN}/audit/audit-abc/undo`);
    expect(renderAlertEmail(viewFor('DELETION'), ADMIN).text).toContain(`${ADMIN}/audit/audit-del/undo`);
  });
});

describe('PRICE_CHANGE renders the SEC-250 fields (AC 3/4)', () => {
  it('shows product, old→new, the verbatim deltaSentence, actor, surface and device, plus a one-tap Undo', () => {
    const view = viewFor('PRICE_CHANGE');
    const { subject, text } = renderAlertEmail(view, ADMIN);
    expect(subject).toBe('Price changed: Indigo Fields No. 7');
    expect(text).toContain('₹84,000 → ₹8,400'); // formatted via core/money
    // The deltaSentence is rendered verbatim — never recomputed in the template.
    if (view.type === 'PRICE_CHANGE') expect(text).toContain(view.deltaSentence);
    expect(text).toContain('Preeti');
    expect(text).toContain('the Console');
    expect(text).toContain('Chrome on macOS (203.0.113.7)'); // the device — SEC-250
    expect(text).toContain(`${ADMIN}/audit/audit-abc/undo`);
  });

  it('the forged-confirmation refusal uses the "A price change was refused" subject — no new type', () => {
    const view: AlertView = { ...viewFor('PRICE_CHANGE'), type: 'PRICE_CHANGE', outcome: 'REFUSED_FORGED_CONFIRMATION' } as AlertView;
    const { subject, text } = renderAlertEmail(view, ADMIN);
    expect(subject).toBe('A price change was refused');
    expect(text).toContain('Nothing changed.');
  });
});

describe('KILL_SWITCH_USED renders both LOCKED and RELEASED (AC 4a)', () => {
  it('each variant carries who/when/where and the "does not close your shop" line', () => {
    const locked = renderAlertEmail({ type: 'KILL_SWITCH_USED', outcome: 'LOCKED', actor: 'Preeti', when: 'just now', device: 'Chrome' }, ADMIN);
    const released = renderAlertEmail({ type: 'KILL_SWITCH_USED', outcome: 'RELEASED', actor: 'Preeti', when: 'just now', device: 'Chrome' }, ADMIN);

    expect(locked.subject).toBe('The studio was locked');
    expect(released.subject).toBe('The studio was unlocked');
    for (const r of [locked, released]) {
      expect(r.text).toContain('It does not close your shop');
      expect(r.text).toContain('Preeti');
      expect(r.text).toContain('Chrome');
    }
  });
});

describe('SEC-241 — only the lock link may carry a credential (AC 5)', () => {
  it('with NO lockUrl, no rendered message embeds a token parameter on any link', () => {
    for (const type of ALERT_TYPES) {
      const { text } = renderAlertEmail(viewFor(type), ADMIN);
      // Undo / Restore / Open-the-order / Sign-out are plain deep links; the lock slot is tokenless.
      expect(text.toLowerCase(), type).not.toContain('token=');
    }
  });

  it('with a tokenised lockUrl (33g), ONLY the "Lock the studio" line carries the token — across all eight', () => {
    const lockUrl = `${ADMIN}/api/lock?token=body.deadbeefsig`;
    for (const type of ALERT_TYPES) {
      const { text } = renderAlertEmail(viewFor(type), ADMIN, lockUrl);
      // The token appears exactly once, and on the lock line.
      const withToken = text.split('\n').filter((line) => line.includes('token='));
      expect(withToken, type).toHaveLength(1);
      expect(withToken[0], type).toContain('Lock the studio:');
      expect(withToken[0], type).toContain(lockUrl);
      // The tokenless lock slot is gone (replaced), and no OTHER link gained a token.
      expect(text, type).not.toContain(`${ADMIN}/security/lock`);
    }
  });
});
