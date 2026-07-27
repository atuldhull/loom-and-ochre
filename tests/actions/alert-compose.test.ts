import type { AlertDeliveryEvent } from '@repo/core/alerts';
import { describe, expect, it } from 'vitest';

import { createAlertComposer, type AuditReadForAlert } from '../../apps/console/src/server/alert-compose';

/**
 * Phase 33e composer — the ids-only `payloadJson` → the rich `AlertView`, over injected readers so
 * the join is unit-tested without a DB. The flagship is PRICE_CHANGE (the SEC-250 fields from the
 * AuditLog row 33c wrote); a payload whose ids no longer resolve returns null (the adapter skips it).
 */

const CREATED = new Date('2026-07-25T09:00:00.000Z');

function priceEvent(entityId: string): AlertDeliveryEvent {
  return {
    alertEventId: 'evt-price',
    type: 'PRICE_CHANGE',
    channel: 'EMAIL',
    payloadJson: { adminUserId: 'admin-1', action: 'product.updatePrice', entityType: 'ProductVariant', entityId, outcome: 'DONE' },
    createdAt: CREATED,
  };
}

const PRICE_AUDIT: NonNullable<AuditReadForAlert> = {
  id: 'audit-9',
  beforeJson: { minor: '8400000', currency: 'INR' },
  afterJson: { price: { minor: '840000', currency: 'INR' }, deltaSentence: '₹84,000 → ₹8,400. That is a decrease of ₹75,600 (−90%).' },
  ip: '203.0.113.7',
  userAgent: 'Chrome on macOS',
  actorId: 'admin-1',
  mode: 'CONSOLE',
};

describe('createAlertComposer — PRICE_CHANGE (the flagship)', () => {
  it('assembles product, old→new, the verbatim deltaSentence, actor, surface, device and auditId', async () => {
    const compose = createAlertComposer({
      latestAudit: () => Promise.resolve(PRICE_AUDIT),
      productLabelByVariant: () => Promise.resolve('Indigo Fields No. 7'),
    });

    const view = await compose(priceEvent('variant-1'));
    expect(view).not.toBeNull();
    if (view === null || view.type !== 'PRICE_CHANGE') throw new Error('expected a PRICE_CHANGE view');

    expect(view.productLabel).toBe('Indigo Fields No. 7');
    expect(view.oldPrice.minor).toBe(8_400_000n);
    expect(view.newPrice.minor).toBe(840_000n);
    expect(view.deltaSentence).toBe(PRICE_AUDIT.afterJson === null ? '' : (PRICE_AUDIT.afterJson as { deltaSentence: string }).deltaSentence);
    expect(view.actor).toBe('admin-1');
    expect(view.surface).toBe('CONSOLE');
    expect(view.device).toBe('Chrome on macOS (203.0.113.7)');
    expect(view.auditId).toBe('audit-9');
    expect(view.outcome).toBe('DONE');
  });

  it('returns null when no AuditLog row resolves (a race or a deleted entity) — the adapter skips it', async () => {
    const compose = createAlertComposer({
      latestAudit: () => Promise.resolve(null),
      productLabelByVariant: () => Promise.resolve(null),
    });
    expect(await compose(priceEvent('variant-gone'))).toBeNull();
  });

  it('returns null for a denial row that carries no before/after money', async () => {
    const compose = createAlertComposer({
      latestAudit: () => Promise.resolve({ ...PRICE_AUDIT, beforeJson: null, afterJson: { action: 'x', code: 'DENIED' } }),
      productLabelByVariant: () => Promise.resolve('x'),
    });
    expect(await compose(priceEvent('variant-1'))).toBeNull();
  });
});
