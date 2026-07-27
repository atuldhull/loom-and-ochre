-- Phase 3 §2.2.2 — all 35 closed enum types, values character-for-character from PRD §20.4.2
-- (DM-09: extended only by migration; Canon §4.2, §5, §6 are the only source).
-- Each CREATE TYPE is wrapped so a re-run is a no-op (duplicate_object).
-- `tag_type` values are lower-kebab, unlike every other enum — copied as printed.
-- `hold_reason` values are marked [ASSUMPTION] in the PRD itself, pending Lead PM confirmation.

DO $$ BEGIN
  CREATE TYPE "availability_type" AS ENUM ('ONE_OF_A_KIND', 'LIMITED_STOCK', 'MADE_TO_ORDER', 'PRE_ORDER', 'SOLD_ARCHIVED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "product_status" AS ENUM ('DRAFT', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "restock_policy" AS ENUM ('NEVER', 'SMALL_BATCHES');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "order_status" AS ENUM ('DRAFT', 'AWAITING_PAYMENT', 'PLACED', 'CONFIRMED', 'IN_PRODUCTION', 'AWAITING_APPROVAL', 'READY_TO_SHIP', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'ON_HOLD', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "payment_status" AS ENUM ('UNPAID', 'AUTHORIZED', 'DEPOSIT_PAID', 'PARTIALLY_PAID', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FAILED', 'EXPIRED', 'CHARGEBACK');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "fulfillment_status" AS ENUM ('UNFULFILLED', 'IN_PRODUCTION', 'READY', 'PARTIALLY_FULFILLED', 'FULFILLED', 'IN_TRANSIT', 'DELIVERED', 'RETURN_REQUESTED', 'RETURNED', 'LOST_OR_DAMAGED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "commission_status" AS ENUM ('SUBMITTED', 'IN_REVIEW', 'DECLINED', 'QUOTED', 'AWAITING_DEPOSIT', 'DEPOSIT_PAID', 'IN_PROGRESS', 'PROOF_SENT', 'REVISION_REQUESTED', 'APPROVED', 'AWAITING_BALANCE', 'FULFILLED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_STUDIO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "reservation_status" AS ENUM ('ACTIVE', 'CONSUMED', 'EXPIRED', 'RELEASED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "payment_gateway" AS ENUM ('RAZORPAY', 'STRIPE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "payment_kind" AS ENUM ('DEPOSIT', 'BALANCE', 'FULL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- COD is modelled but [BLOCKED: OQ-05] — not enabled at launch unless the client says yes.
DO $$ BEGIN
  CREATE TYPE "payment_method" AS ENUM ('UPI', 'CARD', 'NETBANKING', 'WALLET', 'APPLE_PAY', 'GOOGLE_PAY', 'COD');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "return_reason" AS ENUM ('DAMAGED_IN_TRANSIT', 'NOT_AS_EXPECTED', 'WRONG_SCALE_FOR_SPACE', 'CHANGED_MIND');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "return_status" AS ENUM ('REQUESTED', 'APPROVED', 'IN_TRANSIT', 'RECEIVED', 'REFUNDED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "return_resolution" AS ENUM ('REPLACE', 'REPAIR', 'REFUND');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "coupon_type" AS ENUM ('PERCENT', 'FIXED', 'FREE_SHIPPING');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "coupon_applies_to" AS ENUM ('ORDER', 'COLLECTION', 'PRODUCT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "coupon_purpose" AS ENUM ('WELCOME', 'WAITLIST_RECOVERY', 'REVIEW_THANKYOU', 'TRADE_RATE', 'SERVICE_RECOVERY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "media_owner_type" AS ENUM ('PRODUCT', 'PIECE', 'COLLECTION', 'JOURNAL', 'REVIEW', 'COMMISSION', 'RETURN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "media_role" AS ENUM ('HERO', 'IN_ROOM_AT_SCALE', 'IN_HAND_ON_BODY', 'TEXTURE_MACRO', 'REVERSE_EDGES_SIGNATURE', 'MAKERS_MARK', 'PROCESS', 'PACKAGING');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Lower-kebab values, unlike every other enum. Copied as printed (§20.4.2).
DO $$ BEGIN
  CREATE TYPE "tag_type" AS ENUM ('material', 'technique', 'colour-family', 'room', 'occasion', 'size-class', 'price-band', 'availability-type', 'care');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "waitlist_type" AS ENUM ('BACK_IN_STOCK', 'SIMILAR_PIECE', 'NEW_DROP', 'PRE_ORDER_RELEASE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "review_status" AS ENUM ('PENDING', 'PUBLISHED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "enquiry_thread_type" AS ENUM ('COMMISSION', 'TRADE', 'SUPPORT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "enquiry_direction" AS ENUM ('INBOUND', 'OUTBOUND');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "enquiry_author_type" AS ENUM ('CUSTOMER', 'OWNER', 'SYSTEM');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Staff roles defined, dormant at launch.
DO $$ BEGIN
  CREATE TYPE "admin_role" AS ENUM ('OWNER', 'STAFF_EDITOR', 'STAFF_FULFILMENT', 'STAFF_SUPPORT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "actor_type" AS ENUM ('OWNER', 'STAFF', 'CUSTOMER', 'SYSTEM');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "audit_mode" AS ENUM ('CONSOLE', 'STUDIO', 'SYSTEM', 'STOREFRONT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "alert_type" AS ENUM ('NEW_DEVICE_SIGNIN', 'PRICE_CHANGE', 'DELETION', 'REFUND', 'PAYOUT_DRIFT', 'FAILED_ADMIN_LOGIN_BURST');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "webhook_source" AS ENUM ('RAZORPAY', 'STRIPE', 'SHIPROCKET', 'SANITY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "consent_purpose" AS ENUM ('ANALYTICS', 'AD_STORAGE', 'AD_USER_DATA', 'AD_PERSONALIZATION', 'MARKETING_EMAIL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "session_subject_type" AS ENUM ('CUSTOMER', 'ADMIN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "order_channel" AS ENUM ('WEB', 'CONSOLE', 'STUDIO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "setting_scope" AS ENUM ('GLOBAL', 'MARKET');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- [ASSUMPTION] Canon §6.1 requires holdReason to be an enum, customer-visible, but does not
-- enumerate the values; these are proposed and must be confirmed by the Lead PM.
DO $$ BEGIN
  CREATE TYPE "hold_reason" AS ENUM ('FAILED_ADDRESS', 'CUSTOMS_QUERY', 'AWAITING_CUSTOMER_ANSWER', 'MATERIALS_OUT_OF_STOCK', 'RETURN_OPENED', 'LOST_IN_TRANSIT', 'CHARGEBACK_RAISED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
