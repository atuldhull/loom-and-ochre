import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Phase 3 AC 2, extended by phase 5a: exactly 36 enum types — the 35 of PRD §20.4.2 plus
 * `alert_channel` (canon #36; migration 0008) — and every value list matches the canon
 * exactly, in order: no extra value, no missing value, no reorder, and it fails loudly if a
 * 37th type exists. `alert_type` carries canon #36's two appended values (RECOVERY_CODE_USED,
 * KILL_SWITCH_USED — migration 0008, DM-09: extended only by migration, deliberately).
 * The duplication of the table here is the point: the test catches drift in either direction.
 */
const EXPECTED: Record<string, string[]> = {
  availability_type: [
    'ONE_OF_A_KIND',
    'LIMITED_STOCK',
    'MADE_TO_ORDER',
    'PRE_ORDER',
    'SOLD_ARCHIVED',
  ],
  product_status: ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED'],
  restock_policy: ['NEVER', 'SMALL_BATCHES'],
  order_status: [
    'DRAFT',
    'AWAITING_PAYMENT',
    'PLACED',
    'CONFIRMED',
    'IN_PRODUCTION',
    'AWAITING_APPROVAL',
    'READY_TO_SHIP',
    'SHIPPED',
    'DELIVERED',
    'COMPLETED',
    'ON_HOLD',
    'CANCELLED',
  ],
  payment_status: [
    'UNPAID',
    'AUTHORIZED',
    'DEPOSIT_PAID',
    'PARTIALLY_PAID',
    'PAID',
    'PARTIALLY_REFUNDED',
    'REFUNDED',
    'FAILED',
    'EXPIRED',
    'CHARGEBACK',
  ],
  fulfillment_status: [
    'UNFULFILLED',
    'IN_PRODUCTION',
    'READY',
    'PARTIALLY_FULFILLED',
    'FULFILLED',
    'IN_TRANSIT',
    'DELIVERED',
    'RETURN_REQUESTED',
    'RETURNED',
    'LOST_OR_DAMAGED',
  ],
  commission_status: [
    'SUBMITTED',
    'IN_REVIEW',
    'DECLINED',
    'QUOTED',
    'AWAITING_DEPOSIT',
    'DEPOSIT_PAID',
    'IN_PROGRESS',
    'PROOF_SENT',
    'REVISION_REQUESTED',
    'APPROVED',
    'AWAITING_BALANCE',
    'FULFILLED',
    'CANCELLED_BY_CUSTOMER',
    'CANCELLED_BY_STUDIO',
  ],
  reservation_status: ['ACTIVE', 'CONSUMED', 'EXPIRED', 'RELEASED'],
  payment_gateway: ['RAZORPAY', 'STRIPE'],
  payment_kind: ['DEPOSIT', 'BALANCE', 'FULL'],
  payment_method: ['UPI', 'CARD', 'NETBANKING', 'WALLET', 'APPLE_PAY', 'GOOGLE_PAY', 'COD'],
  return_reason: ['DAMAGED_IN_TRANSIT', 'NOT_AS_EXPECTED', 'WRONG_SCALE_FOR_SPACE', 'CHANGED_MIND'],
  return_status: ['REQUESTED', 'APPROVED', 'IN_TRANSIT', 'RECEIVED', 'REFUNDED', 'REJECTED'],
  return_resolution: ['REPLACE', 'REPAIR', 'REFUND'],
  coupon_type: ['PERCENT', 'FIXED', 'FREE_SHIPPING'],
  coupon_applies_to: ['ORDER', 'COLLECTION', 'PRODUCT'],
  coupon_purpose: [
    'WELCOME',
    'WAITLIST_RECOVERY',
    'REVIEW_THANKYOU',
    'TRADE_RATE',
    'SERVICE_RECOVERY',
  ],
  media_owner_type: ['PRODUCT', 'PIECE', 'COLLECTION', 'JOURNAL', 'REVIEW', 'COMMISSION', 'RETURN'],
  media_role: [
    'HERO',
    'IN_ROOM_AT_SCALE',
    'IN_HAND_ON_BODY',
    'TEXTURE_MACRO',
    'REVERSE_EDGES_SIGNATURE',
    'MAKERS_MARK',
    'PROCESS',
    'PACKAGING',
  ],
  tag_type: [
    'material',
    'technique',
    'colour-family',
    'room',
    'occasion',
    'size-class',
    'price-band',
    'availability-type',
    'care',
  ],
  waitlist_type: ['BACK_IN_STOCK', 'SIMILAR_PIECE', 'NEW_DROP', 'PRE_ORDER_RELEASE'],
  review_status: ['PENDING', 'PUBLISHED', 'REJECTED'],
  enquiry_thread_type: ['COMMISSION', 'TRADE', 'SUPPORT'],
  enquiry_direction: ['INBOUND', 'OUTBOUND'],
  enquiry_author_type: ['CUSTOMER', 'OWNER', 'SYSTEM'],
  admin_role: ['OWNER', 'STAFF_EDITOR', 'STAFF_FULFILMENT', 'STAFF_SUPPORT'],
  actor_type: ['OWNER', 'STAFF', 'CUSTOMER', 'SYSTEM'],
  audit_mode: ['CONSOLE', 'STUDIO', 'SYSTEM', 'STOREFRONT'],
  alert_type: [
    'NEW_DEVICE_SIGNIN',
    'PRICE_CHANGE',
    'DELETION',
    'REFUND',
    'PAYOUT_DRIFT',
    'FAILED_ADMIN_LOGIN_BURST',
    // Canon #36 (v2.1) — appended by migration 0008 (phase 5a), never reordered.
    'RECOVERY_CODE_USED',
    'KILL_SWITCH_USED',
  ],
  // Canon #36 — EMAIL | PHONE_CALL only; PRD §20.4.7's SMS/PUSH are dead (no vendor).
  // The 36th type, added by migration 0008 (phase 5a).
  alert_channel: ['EMAIL', 'PHONE_CALL'],
  webhook_source: ['RAZORPAY', 'STRIPE', 'SHIPROCKET', 'SANITY'],
  consent_purpose: [
    'ANALYTICS',
    'AD_STORAGE',
    'AD_USER_DATA',
    'AD_PERSONALIZATION',
    'MARKETING_EMAIL',
  ],
  session_subject_type: ['CUSTOMER', 'ADMIN'],
  order_channel: ['WEB', 'CONSOLE', 'STUDIO'],
  setting_scope: ['GLOBAL', 'MARKET'],
  hold_reason: [
    'FAILED_ADDRESS',
    'CUSTOMS_QUERY',
    'AWAITING_CUSTOMER_ANSWER',
    'MATERIALS_OUT_OF_STOCK',
    'RETURN_OPENED',
    'LOST_IN_TRANSIT',
    'CHARGEBACK_RAISED',
  ],
  // The 37th type, added by migration 0019 (phase 9a) — PRD §11.5.5.1 (proposed entity
  // X-22): ORDER = a paid order's placement transaction (phase 24), QUOTE = an issued
  // Commission/Trade quote (phases 38/43). This phase only reads the ledger.
  capacity_booking_source: ['ORDER', 'QUOTE'],
};

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the closed enum inventory (AC 2, DM-09)', () => {
  it('given pg_enum, when read, then all 37 types match the canon exactly, in order, and no 38th exists', async () => {
    const result = (await pools.poolUnpooled.query(
      `SELECT t.typname AS name, e.enumlabel AS label
         FROM pg_type t
         JOIN pg_enum e ON e.enumtypid = t.oid
        WHERE t.typtype = 'e'
        ORDER BY t.typname, e.enumsortorder`,
    )) as { rows: { name: string; label: string }[] };

    const actual: Record<string, string[]> = {};
    for (const { name, label } of result.rows) {
      (actual[name] ??= []).push(label);
    }

    expect(Object.keys(EXPECTED)).toHaveLength(37);
    // Exact object equality: an extra type, a missing type, an extra value, a missing value
    // or a reorder all fail — with the diff naming the offender.
    expect(actual).toEqual(EXPECTED);
  });
});
