import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * The closed enums (DM-09): the 35 types of PRD §20.4.2 copied character-for-character, plus
 * `alert_channel` and the two `alert_type` values canon #36 (v2.1) adds — both extended only
 * by migration (0008). The value lists in Canon §4.2, §5 and §6 are the only source. This file
 * is the single source of the TypeScript union types — derived, never hand-maintained.
 *
 * `hold_reason`'s values are marked [ASSUMPTION] in the PRD itself (Canon §6.1 requires the
 * enum but does not enumerate it); they are proposed pending Lead PM confirmation.
 */

export const availabilityType = pgEnum('availability_type', [
  'ONE_OF_A_KIND',
  'LIMITED_STOCK',
  'MADE_TO_ORDER',
  'PRE_ORDER',
  'SOLD_ARCHIVED',
] as const);
export type AvailabilityType = (typeof availabilityType.enumValues)[number];

export const productStatus = pgEnum('product_status', [
  'DRAFT',
  'SCHEDULED',
  'PUBLISHED',
  'ARCHIVED',
] as const);
export type ProductStatus = (typeof productStatus.enumValues)[number];

export const restockPolicy = pgEnum('restock_policy', ['NEVER', 'SMALL_BATCHES'] as const);
export type RestockPolicy = (typeof restockPolicy.enumValues)[number];

export const orderStatus = pgEnum('order_status', [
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
] as const);
export type OrderStatus = (typeof orderStatus.enumValues)[number];

export const paymentStatus = pgEnum('payment_status', [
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
] as const);
export type PaymentStatus = (typeof paymentStatus.enumValues)[number];

export const fulfillmentStatus = pgEnum('fulfillment_status', [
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
] as const);
export type FulfillmentStatus = (typeof fulfillmentStatus.enumValues)[number];

export const commissionStatus = pgEnum('commission_status', [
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
] as const);
export type CommissionStatus = (typeof commissionStatus.enumValues)[number];

export const reservationStatus = pgEnum('reservation_status', [
  'ACTIVE',
  'CONSUMED',
  'EXPIRED',
  'RELEASED',
] as const);
export type ReservationStatus = (typeof reservationStatus.enumValues)[number];

export const paymentGateway = pgEnum('payment_gateway', ['RAZORPAY', 'STRIPE'] as const);
export type PaymentGateway = (typeof paymentGateway.enumValues)[number];

export const paymentKind = pgEnum('payment_kind', ['DEPOSIT', 'BALANCE', 'FULL'] as const);
export type PaymentKind = (typeof paymentKind.enumValues)[number];

// COD is modelled but [BLOCKED: OQ-05] — not enabled at launch unless the client says yes.
export const paymentMethod = pgEnum('payment_method', [
  'UPI',
  'CARD',
  'NETBANKING',
  'WALLET',
  'APPLE_PAY',
  'GOOGLE_PAY',
  'COD',
] as const);
export type PaymentMethod = (typeof paymentMethod.enumValues)[number];

export const returnReason = pgEnum('return_reason', [
  'DAMAGED_IN_TRANSIT',
  'NOT_AS_EXPECTED',
  'WRONG_SCALE_FOR_SPACE',
  'CHANGED_MIND',
] as const);
export type ReturnReason = (typeof returnReason.enumValues)[number];

export const returnStatus = pgEnum('return_status', [
  'REQUESTED',
  'APPROVED',
  'IN_TRANSIT',
  'RECEIVED',
  'REFUNDED',
  'REJECTED',
] as const);
export type ReturnStatus = (typeof returnStatus.enumValues)[number];

export const returnResolution = pgEnum('return_resolution', [
  'REPLACE',
  'REPAIR',
  'REFUND',
] as const);
export type ReturnResolution = (typeof returnResolution.enumValues)[number];

export const couponType = pgEnum('coupon_type', ['PERCENT', 'FIXED', 'FREE_SHIPPING'] as const);
export type CouponType = (typeof couponType.enumValues)[number];

export const couponAppliesTo = pgEnum('coupon_applies_to', [
  'ORDER',
  'COLLECTION',
  'PRODUCT',
] as const);
export type CouponAppliesTo = (typeof couponAppliesTo.enumValues)[number];

export const couponPurpose = pgEnum('coupon_purpose', [
  'WELCOME',
  'WAITLIST_RECOVERY',
  'REVIEW_THANKYOU',
  'TRADE_RATE',
  'SERVICE_RECOVERY',
] as const);
export type CouponPurpose = (typeof couponPurpose.enumValues)[number];

export const mediaOwnerType = pgEnum('media_owner_type', [
  'PRODUCT',
  'PIECE',
  'COLLECTION',
  'JOURNAL',
  'REVIEW',
  'COMMISSION',
  'RETURN',
] as const);
export type MediaOwnerType = (typeof mediaOwnerType.enumValues)[number];

export const mediaRole = pgEnum('media_role', [
  'HERO',
  'IN_ROOM_AT_SCALE',
  'IN_HAND_ON_BODY',
  'TEXTURE_MACRO',
  'REVERSE_EDGES_SIGNATURE',
  'MAKERS_MARK',
  'PROCESS',
  'PACKAGING',
] as const);
export type MediaRole = (typeof mediaRole.enumValues)[number];

// Unlike every other enum, tag_type values are lower-kebab — copied as printed (§20.4.2).
export const tagType = pgEnum('tag_type', [
  'material',
  'technique',
  'colour-family',
  'room',
  'occasion',
  'size-class',
  'price-band',
  'availability-type',
  'care',
] as const);
export type TagType = (typeof tagType.enumValues)[number];

export const waitlistType = pgEnum('waitlist_type', [
  'BACK_IN_STOCK',
  'SIMILAR_PIECE',
  'NEW_DROP',
  'PRE_ORDER_RELEASE',
] as const);
export type WaitlistType = (typeof waitlistType.enumValues)[number];

export const reviewStatus = pgEnum('review_status', ['PENDING', 'PUBLISHED', 'REJECTED'] as const);
export type ReviewStatus = (typeof reviewStatus.enumValues)[number];

export const enquiryThreadType = pgEnum('enquiry_thread_type', [
  'COMMISSION',
  'TRADE',
  'SUPPORT',
] as const);
export type EnquiryThreadType = (typeof enquiryThreadType.enumValues)[number];

export const enquiryDirection = pgEnum('enquiry_direction', ['INBOUND', 'OUTBOUND'] as const);
export type EnquiryDirection = (typeof enquiryDirection.enumValues)[number];

export const enquiryAuthorType = pgEnum('enquiry_author_type', [
  'CUSTOMER',
  'OWNER',
  'SYSTEM',
] as const);
export type EnquiryAuthorType = (typeof enquiryAuthorType.enumValues)[number];

// Staff roles defined, dormant at launch (§20.4.2).
export const adminRole = pgEnum('admin_role', [
  'OWNER',
  'STAFF_EDITOR',
  'STAFF_FULFILMENT',
  'STAFF_SUPPORT',
] as const);
export type AdminRole = (typeof adminRole.enumValues)[number];

export const actorType = pgEnum('actor_type', ['OWNER', 'STAFF', 'CUSTOMER', 'SYSTEM'] as const);
export type ActorType = (typeof actorType.enumValues)[number];

export const auditMode = pgEnum('audit_mode', [
  'CONSOLE',
  'STUDIO',
  'SYSTEM',
  'STOREFRONT',
] as const);
export type AuditMode = (typeof auditMode.enumValues)[number];

// Canon #36 (v2.1) adds RECOVERY_CODE_USED and KILL_SWITCH_USED to PRD §20.4.2's six values.
// Extended by migration 0008 (DM-09) — appended, never reordered.
export const alertType = pgEnum('alert_type', [
  'NEW_DEVICE_SIGNIN',
  'PRICE_CHANGE',
  'DELETION',
  'REFUND',
  'PAYOUT_DRIFT',
  'FAILED_ADMIN_LOGIN_BURST',
  'RECOVERY_CODE_USED',
  'KILL_SWITCH_USED',
] as const);
export type AlertType = (typeof alertType.enumValues)[number];

// Canon #36: AlertEvent.channel is EMAIL | PHONE_CALL only. PRD §20.4.2 never declared this
// type (§20.4.7 printed a dead EMAIL|SMS|PUSH inline — SMS and PUSH are REMOVED in canon
// v2.1: they had no vendor). This is the 36th enum type, added by migration 0008 (DM-09).
export const alertChannel = pgEnum('alert_channel', ['EMAIL', 'PHONE_CALL'] as const);
export type AlertChannel = (typeof alertChannel.enumValues)[number];

export const webhookSource = pgEnum('webhook_source', [
  'RAZORPAY',
  'STRIPE',
  'SHIPROCKET',
  'SANITY',
] as const);
export type WebhookSource = (typeof webhookSource.enumValues)[number];

export const consentPurpose = pgEnum('consent_purpose', [
  'ANALYTICS',
  'AD_STORAGE',
  'AD_USER_DATA',
  'AD_PERSONALIZATION',
  'MARKETING_EMAIL',
] as const);
export type ConsentPurpose = (typeof consentPurpose.enumValues)[number];

export const sessionSubjectType = pgEnum('session_subject_type', ['CUSTOMER', 'ADMIN'] as const);
export type SessionSubjectType = (typeof sessionSubjectType.enumValues)[number];

export const orderChannel = pgEnum('order_channel', ['WEB', 'CONSOLE', 'STUDIO'] as const);
export type OrderChannel = (typeof orderChannel.enumValues)[number];

export const settingScope = pgEnum('setting_scope', ['GLOBAL', 'MARKET'] as const);
export type SettingScope = (typeof settingScope.enumValues)[number];

// [ASSUMPTION] in the PRD itself: Canon §6.1 requires holdReason to be an enum and
// customer-visible but does not enumerate the values. Proposed, pending Lead PM confirmation.
export const holdReason = pgEnum('hold_reason', [
  'FAILED_ADDRESS',
  'CUSTOMS_QUERY',
  'AWAITING_CUSTOMER_ANSWER',
  'MATERIALS_OUT_OF_STOCK',
  'RETURN_OPENED',
  'LOST_IN_TRANSIT',
  'CHARGEBACK_RAISED',
] as const);
export type HoldReason = (typeof holdReason.enumValues)[number];

// Phase 9a §2.3 — the CapacityBooking ledger's source (PRD §11.5.5.1, proposed entity X-22):
// ORDER = written by a paid order's placement transaction (phase 24); QUOTE = an issued
// Commission/Trade quote against a DRAFT Order (phases 38/43). This phase only READS the
// ledger; the writers own the transitions.
export const capacityBookingSource = pgEnum('capacity_booking_source', ['ORDER', 'QUOTE'] as const);
export type CapacityBookingSource = (typeof capacityBookingSource.enumValues)[number];
