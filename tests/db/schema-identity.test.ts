import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Phase 5a acceptance — AC 2 (the seven ops/admin tables and their universal columns),
 * AC 3 (the enum changes), AC 9 (the deletedBy → AdminUser FK on every soft-deletable
 * table) and AC 11 (no float-family column anywhere new). 5b, 5c and 5d EXTEND this file
 * with their own tables — that is by design (phase 5a §6).
 *
 * Phase 5b acceptance — AC 2 (the eight customer/cart tables and their universal columns),
 * AC 8 (Cart.token stays uuid; Session.tokenHash and Wishlist.shareToken are text), AC 9
 * (no float-family column) and AC 10 (the deletedBy FK on all eight).
 *
 * Phase 5c acceptance — AC 2 (the eight order/payment tables; CouponRedemption is the
 * documented join-table exception), AC 3 (the twelve DM-02 snapshot columns, canon
 * spelling, all NOT NULL), AC 4 (the two address-snapshot jsonb columns), AC 6/AC 7 (DM-01:
 * every *Minor is bigint; the ONLY numeric columns are OrderLine.taxRatePct and
 * Payment.fxRate), AC 8 (both DM-11 idempotency keys NOT NULL), AC 11 (orderNumber is a
 * human code, never a uuid) and AC 13 (Cart.giftNoteId got its FK).
 *
 * Phase 5d acceptance — AC 2 (the nine fulfilment/engagement tables; ShipmentLine is the
 * documented join-table exception) and the WHOLE-OF-PHASE-5 COMPLETENESS SWEEP (§2.6):
 * the 32-table list, the canon §8.2 #1–#43 diff against information_schema (ContentDocument
 * #40 alone excepted — it is Sanity), the universal-column check with its documented
 * exceptions, the no-uuid-identifier check (AC 8) and the database-wide money/numeric
 * perimeter (AC 12). This file is the proof that phase 5 is done.
 */

const NEW_TABLES = [
  'AdminCredential',
  'AdminRecoveryCode',
  'AdminUser',
  'AlertEvent',
  'ConsentRecord',
  'Setting',
  'WebhookEvent',
] as const;

const SOFT_DELETABLE_NEW_TABLES = NEW_TABLES.filter((t) => t !== 'WebhookEvent');

/** Phase 5b (migrations 0012/0013) — all eight are soft-deletable business tables. */
const CUSTOMER_CART_TABLES = [
  'Address',
  'Cart',
  'CartLine',
  'Customer',
  'Reservation',
  'Session',
  'Wishlist',
  'WishlistItem',
] as const;

const UNIVERSAL_COLUMNS = [
  'id',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'deletedBy',
  'deleteReason',
  'version',
] as const;

/**
 * Every soft-deletable table in the database as of 5d — phase 5 complete: 11 from phase 4
 * + 6 from 5a + 8 from 5b + 7 from 5c + 8 from 5d (CouponRedemption and ShipmentLine are
 * join tables — createdAt only, no deletedBy).
 */
const DELETED_BY_TABLES = [
  'Address',
  'AdminCredential',
  'AdminRecoveryCode',
  'AdminUser',
  'AlertEvent',
  'COA',
  'Cart',
  'CartLine',
  'Category',
  'Collection',
  'CommissionRequest',
  'ConsentRecord',
  'Coupon',
  'Customer',
  'Edition',
  'EnquiryMessage',
  'GiftCard',
  'GiftNote',
  'InventoryItem',
  'Media',
  'Order',
  'OrderLine',
  'Payment',
  'Piece',
  'Product',
  'ProductToySafety', // 35a — the 1:1 child-safety record (migration 0027) is soft-deletable
  'ProductVariant',
  'ProductionUpdate',
  'Redirect',
  'Refund',
  'Reservation',
  'Return',
  'Review',
  'Session',
  'Setting',
  'Shipment',
  'Tag',
  'VariantPrice',
  'WaitlistEntry',
  'Wishlist',
  'WishlistItem',
] as const;

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the seven ops/admin tables exist (AC 2)', () => {
  it('given migration 0009, when reading information_schema.tables, then all seven exist', async () => {
    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [[...NEW_TABLES]],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...NEW_TABLES]);
  });

  it.each([...SOFT_DELETABLE_NEW_TABLES])(
    'given soft-deletable table %s, when reading its columns, then it carries all seven universal columns',
    async (tableName) => {
      const rows = await query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [tableName],
      );
      const columns = rows.map((r) => r.column_name);
      for (const universal of UNIVERSAL_COLUMNS) {
        expect(columns, `${tableName} is missing ${universal}`).toContain(universal);
      }
    },
  );

  it('given WebhookEvent (the documented append-only exception, PRD §20.4.3), when reading its columns, then it is exactly id + createdAt + its own fields — no soft-delete trio, no version, no updatedAt', async () => {
    const rows = await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'WebhookEvent'`,
    );
    expect(rows.map((r) => r.column_name).sort()).toEqual([
      'attempts',
      'createdAt',
      'externalEventId',
      'id',
      'lastError',
      'payloadJson',
      'processedAt',
      'receivedAt',
      'source',
    ]);
  });

  it('given the six soft-deletable new tables, when reading pg_trigger, then each has its set_updated_at trigger and WebhookEvent has none', async () => {
    const rows = await query<{ tgname: string; table_name: string }>(
      `SELECT t.tgname, c.relname AS table_name
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND t.tgname LIKE 'trg\\_set\\_updated\\_at\\_%'
          AND c.relname = ANY($1)`,
      [[...NEW_TABLES]],
    );
    expect(rows.map((r) => r.tgname).sort()).toEqual([
      'trg_set_updated_at_admin_credential',
      'trg_set_updated_at_admin_recovery_code',
      'trg_set_updated_at_admin_user',
      'trg_set_updated_at_alert_event',
      'trg_set_updated_at_consent_record',
      'trg_set_updated_at_setting',
    ]);
    expect(rows.some((r) => r.table_name === 'WebhookEvent')).toBe(false);
  });
});

describe('the enum changes (AC 3 — canon #36, DM-09)', () => {
  it('given pg_enum, when reading alert_type, then it is phase 3’s six values plus RECOVERY_CODE_USED and KILL_SWITCH_USED, appended in order — none removed, none reordered', async () => {
    const rows = await query<{ enumlabel: string }>(
      `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
       WHERE t.typname = 'alert_type' ORDER BY e.enumsortorder`,
    );
    expect(rows.map((r) => r.enumlabel)).toEqual([
      'NEW_DEVICE_SIGNIN',
      'PRICE_CHANGE',
      'DELETION',
      'REFUND',
      'PAYOUT_DRIFT',
      'FAILED_ADMIN_LOGIN_BURST',
      'RECOVERY_CODE_USED',
      'KILL_SWITCH_USED',
    ]);
  });

  it('given pg_enum, when reading alert_channel, then it is exactly EMAIL and PHONE_CALL — SMS and PUSH do not exist (canon #36: they had no vendor)', async () => {
    const rows = await query<{ enumlabel: string }>(
      `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
       WHERE t.typname = 'alert_channel' ORDER BY e.enumsortorder`,
    );
    expect(rows.map((r) => r.enumlabel)).toEqual(['EMAIL', 'PHONE_CALL']);
  });
});

describe('the deletedBy backfill (AC 9 — DM-04, migration 0011; extended through 0016)', () => {
  it('given every table with a deletedBy column, when read from information_schema, then the set is exactly the 40 soft-deletable tables', async () => {
    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'deletedBy'`,
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...DELETED_BY_TABLES].sort());
  });

  it('given the 40 tables, when reading pg_constraint, then each has fk_<table>_deleted_by from deletedBy to AdminUser.id', async () => {
    const rows = await query<{
      conname: string;
      table_name: string;
      column_name: string;
      foreign_table: string;
      foreign_column: string;
    }>(
      `SELECT c.conname,
              src.relname   AS table_name,
              a.attname     AS column_name,
              dst.relname   AS foreign_table,
              fa.attname    AS foreign_column
         FROM pg_constraint c
         JOIN pg_class src ON src.oid = c.conrelid
         JOIN pg_class dst ON dst.oid = c.confrelid
         JOIN pg_attribute a  ON a.attrelid = c.conrelid  AND a.attnum  = ANY(c.conkey)
         JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = ANY(c.confkey)
        WHERE c.contype = 'f' AND a.attname = 'deletedBy'`,
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...DELETED_BY_TABLES]);
    for (const row of rows) {
      expect(row.foreign_table, row.conname).toBe('AdminUser');
      expect(row.foreign_column, row.conname).toBe('id');
      expect(row.conname).toMatch(/^fk_[a-z_]+_deleted_by$/);
    }
  });

  it('given an AdminUser referenced by a deletedBy, when hard-DELETEd (as owner — the app role has no DELETE at all), then Postgres refuses with 23503 — nothing cascades', async () => {
    const adminId = newId();
    const tagId = newId();
    const suffix = newId();
    try {
      await query(
        `INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive")
         VALUES ($1, $2, $3, 'Fixture Admin', true)`,
        [adminId, `sub-${suffix}`, `fixture-${suffix}@example.test`],
      );
      await query(
        `INSERT INTO "Tag" ("id", "type", "slug", "label", "isDerived", "deletedAt", "deletedBy", "deleteReason")
         VALUES ($1, 'material', $2, 'Fixture', false, now(), $3, 'phase 5a AC 9 fixture')`,
        [tagId, `fixture-${suffix}`, adminId],
      );
      let caught: { code?: string; constraint?: string } | undefined;
      try {
        await query(`DELETE FROM "AdminUser" WHERE "id" = $1`, [adminId]);
      } catch (error) {
        caught = error as { code?: string; constraint?: string };
      }
      expect(caught, 'the DELETE must be refused').toBeDefined();
      expect(caught?.code).toBe('23503');
      expect(caught?.constraint).toBe('fk_tag_deleted_by');
    } finally {
      await query(`DELETE FROM "Tag" WHERE "id" = $1`, [tagId]);
      await query(`DELETE FROM "AdminUser" WHERE "id" = $1`, [adminId]);
    }
  });
});

describe('the eight customer/cart tables exist (phase 5b AC 2)', () => {
  it('given migrations 0012/0013, when reading information_schema.tables, then all eight exist', async () => {
    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [[...CUSTOMER_CART_TABLES]],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...CUSTOMER_CART_TABLES]);
  });

  it.each([...CUSTOMER_CART_TABLES])(
    'given table %s, when reading its columns, then it carries all seven universal columns',
    async (tableName) => {
      const rows = await query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [tableName],
      );
      const columns = rows.map((r) => r.column_name);
      for (const universal of UNIVERSAL_COLUMNS) {
        expect(columns, `${tableName} is missing ${universal}`).toContain(universal);
      }
    },
  );

  it('given the eight tables, when reading pg_trigger, then each has its set_updated_at trigger', async () => {
    const rows = await query<{ tgname: string }>(
      `SELECT t.tgname
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND t.tgname LIKE 'trg\\_set\\_updated\\_at\\_%'
          AND c.relname = ANY($1)`,
      [[...CUSTOMER_CART_TABLES]],
    );
    expect(rows.map((r) => r.tgname).sort()).toEqual([
      'trg_set_updated_at_address',
      'trg_set_updated_at_cart',
      'trg_set_updated_at_cart_line',
      'trg_set_updated_at_customer',
      'trg_set_updated_at_reservation',
      'trg_set_updated_at_session',
      'trg_set_updated_at_wishlist',
      'trg_set_updated_at_wishlist_item',
    ]);
  });
});

describe('token/identifier column types (phase 5b AC 8 — §2.2)', () => {
  it('given Cart.token, Session.tokenHash and Wishlist.shareToken, when reading udt_name, then token is uuid (the opaque cookie value) and the other two are text', async () => {
    const rows = await query<{ table_name: string; column_name: string; udt_name: string }>(
      `SELECT table_name, column_name, udt_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (table_name, column_name) IN
             (('Cart', 'token'), ('Session', 'tokenHash'), ('Wishlist', 'shareToken'))`,
    );
    const byColumn = new Map(rows.map((r) => [`${r.table_name}.${r.column_name}`, r.udt_name]));
    expect(byColumn.get('Cart.token')).toBe('uuid'); // the one deliberate uuid in the identifiers family
    expect(byColumn.get('Session.tokenHash')).toBe('text');
    expect(byColumn.get('Wishlist.shareToken')).toBe('text');
  });

  it('given Customer.email and Cart.couponCode, when reading udt_name, then both are citext', async () => {
    const rows = await query<{ table_name: string; column_name: string; udt_name: string }>(
      `SELECT table_name, column_name, udt_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (table_name, column_name) IN (('Customer', 'email'), ('Cart', 'couponCode'))`,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.udt_name, `${row.table_name}.${row.column_name}`).toBe('citext');
    }
  });

  it('given Session.mode, when reading its type, then it is text — deliberately NOT an enum (PRD §20.4.6 #25)', async () => {
    const rows = await query<{ udt_name: string }>(
      `SELECT udt_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'Session' AND column_name = 'mode'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.udt_name).toBe('text');
  });
});

describe('no float-family column in the eight customer/cart tables (phase 5b AC 9 — DM-01)', () => {
  it('given the eight tables, when reading information_schema.columns, then no column is numeric, real, double precision, money or float — and every *Minor column is bigint', async () => {
    const floats = await query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1)
         AND data_type IN ('numeric', 'real', 'double precision', 'money')`,
      [[...CUSTOMER_CART_TABLES]],
    );
    expect(floats).toEqual([]);
    const minor = await query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1) AND column_name LIKE '%Minor%'`,
      [[...CUSTOMER_CART_TABLES]],
    );
    // Customer.lifetimeValueMinor and CartLine.unitPriceMinorAtAdd — canon's own names.
    expect(minor.map((r) => `${r.table_name}.${r.column_name}`).sort()).toEqual([
      'CartLine.unitPriceMinorAtAdd',
      'Customer.lifetimeValueMinor',
    ]);
    for (const row of minor) {
      expect(row.data_type, `${row.table_name}.${row.column_name}`).toBe('bigint');
    }
  });
});

describe('Cart.giftNoteId has its FK — 5b’s debt, paid by 5c (phase 5c AC 13)', () => {
  it('given Cart, when reading pg_constraint, then its FKs are exactly customerId, deletedBy and 5c’s fk_cart_giftnoteid', async () => {
    const rows = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE contype = 'f' AND conrelid = '"Cart"'::regclass`,
    );
    expect(rows.map((r) => r.conname).sort()).toEqual([
      'fk_cart_customer_id',
      'fk_cart_deleted_by',
      // The 5c phase file's name, verbatim (AC 13) — it deviates from the snake scheme
      // (0013's comment anticipated fk_cart_gift_note_id; the phase file's AC wins).
      'fk_cart_giftnoteid',
    ]);
  });

  it('given the database, when counting tables named like GiftNote, then exactly one GiftNote table exists (AC 13)', async () => {
    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND lower(table_name) = 'giftnote'`,
    );
    expect(rows.map((r) => r.table_name)).toEqual(['GiftNote']);
  });
});

describe('no float-family column (AC 11 — DM-01)', () => {
  it('given the seven new tables, when reading information_schema.columns, then no column is numeric, real, double precision, money or float', async () => {
    const rows = await query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1)
         AND data_type IN ('numeric', 'real', 'double precision', 'money')`,
      [[...NEW_TABLES]],
    );
    expect(rows).toEqual([]);
  });
});

describe('the five human-code sequences (DM-03 — migration 0009)', () => {
  it('given pg_sequences, when read, then all five exist and order_number_seq starts at 10001', async () => {
    const rows = await query<{ sequencename: string; start_value: string }>(
      `SELECT sequencename, start_value FROM pg_sequences
       WHERE schemaname = 'public' AND sequencename <> '__drizzle_migrations_id_seq'
       ORDER BY sequencename`,
    );
    expect(rows.map((r) => r.sequencename)).toEqual([
      'coa_number_seq',
      'commission_ref_seq',
      'edition_code_seq',
      'order_number_seq',
      'piece_code_seq',
    ]);
    const starts = new Map(rows.map((r) => [r.sequencename, r.start_value]));
    expect(starts.get('order_number_seq')).toBe('10001');
    for (const other of [
      'coa_number_seq',
      'commission_ref_seq',
      'edition_code_seq',
      'piece_code_seq',
    ]) {
      expect(starts.get(other)).toBe('1');
    }
  });
});

describe('phase 4 still holds (AC 10)', () => {
  it('given NN-04 Guard 2, when reading pg_indexes, then uq_piece_sold_order_line_id still exists with its predicate', async () => {
    const rows = await query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND indexname = 'uq_piece_sold_order_line_id'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.indexdef).toMatch(/UNIQUE/);
    expect(rows[0]!.indexdef).toMatch(/WHERE.*soldOrderLineId.*IS NOT NULL/);
  });

  it('given Piece.pieceCode and Edition.editionCode, when read, then both are still text (not uuid) and still UNIQUE', async () => {
    const columns = await query<{ table_name: string; column_name: string; udt_name: string }>(
      `SELECT table_name, column_name, udt_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (table_name, column_name) IN (('Piece', 'pieceCode'), ('Edition', 'editionCode'))`,
    );
    expect(columns).toHaveLength(2);
    for (const column of columns) {
      expect(column.udt_name, `${column.table_name}.${column.column_name}`).toBe('text');
    }
    const uniques = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint
       WHERE contype = 'u' AND conname IN ('uq_piece_piece_code', 'uq_edition_edition_code')`,
    );
    expect(uniques.map((r) => r.conname).sort()).toEqual([
      'uq_edition_edition_code',
      'uq_piece_piece_code',
    ]);
  });
});

/** Phase 5c (migrations 0014/0015) — the eight order/payment tables. */
const ORDER_PAYMENT_TABLES = [
  'Coupon',
  'CouponRedemption',
  'GiftCard',
  'GiftNote',
  'Order',
  'OrderLine',
  'Payment',
  'Refund',
] as const;

const SOFT_DELETABLE_ORDER_PAYMENT_TABLES = ORDER_PAYMENT_TABLES.filter(
  (t) => t !== 'CouponRedemption',
);

/** Canon DM-02's twelve, spelled exactly as canon spells them — four do NOT end in Snapshot. */
const DM02_SNAPSHOT_COLUMNS = [
  'titleSnapshot',
  'skuSnapshot',
  'productSlugSnapshot',
  'mediaUrlSnapshot',
  'unitPriceMinor',
  'currency',
  'taxRatePct',
  'taxAmountMinor',
  'availabilityTypeSnapshot',
  'leadTimeDaysSnapshot',
  'hsCodeSnapshot',
  'countryOfOriginSnapshot',
] as const;

describe('the eight order/payment tables exist (phase 5c AC 2)', () => {
  it('given migrations 0014/0015, when reading information_schema.tables, then all eight exist', async () => {
    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [[...ORDER_PAYMENT_TABLES]],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...ORDER_PAYMENT_TABLES]);
  });

  it.each([...SOFT_DELETABLE_ORDER_PAYMENT_TABLES])(
    'given table %s, when reading its columns, then it carries all seven universal columns',
    async (tableName) => {
      const rows = await query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [tableName],
      );
      const columns = rows.map((r) => r.column_name);
      for (const universal of UNIVERSAL_COLUMNS) {
        expect(columns, `${tableName} is missing ${universal}`).toContain(universal);
      }
    },
  );

  it('given CouponRedemption (the documented join-table exception, PRD §20.4.3), when reading its columns, then it is exactly couponId + orderId + customerId + createdAt — no id, no soft-delete trio, no version, no updatedAt', async () => {
    const rows = await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'CouponRedemption'`,
    );
    expect(rows.map((r) => r.column_name).sort()).toEqual([
      'couponId',
      'createdAt',
      'customerId',
      'orderId',
    ]);
  });

  it('given CouponRedemption, when reading pg_constraint, then its PK is the composite (couponId, orderId) — PRD §20.4.5 #20’s UNIQUE is the PK itself', async () => {
    const rows = await query<{ conname: string; def: string }>(
      `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE contype = 'p' AND conrelid = '"CouponRedemption"'::regclass`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.conname).toBe('CouponRedemption_couponId_orderId_pk');
    expect(rows[0]!.def).toBe('PRIMARY KEY ("couponId", "orderId")');
  });

  it('given the seven soft-deletable tables, when reading pg_trigger, then each has its set_updated_at trigger and CouponRedemption has none', async () => {
    const rows = await query<{ tgname: string; table_name: string }>(
      `SELECT t.tgname, c.relname AS table_name
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND t.tgname LIKE 'trg\\_set\\_updated\\_at\\_%'
          AND c.relname = ANY($1)`,
      [[...ORDER_PAYMENT_TABLES]],
    );
    expect(rows.map((r) => r.tgname).sort()).toEqual([
      'trg_set_updated_at_coupon',
      'trg_set_updated_at_gift_card',
      'trg_set_updated_at_gift_note',
      'trg_set_updated_at_order',
      'trg_set_updated_at_order_line',
      'trg_set_updated_at_payment',
      'trg_set_updated_at_refund',
    ]);
    expect(rows.some((r) => r.table_name === 'CouponRedemption')).toBe(false);
  });
});

describe('the DM-02 snapshot surface (phase 5c AC 3, AC 4)', () => {
  it('given OrderLine, when reading information_schema.columns, then all twelve DM-02 snapshot columns exist under canon’s exact names and every one is NOT NULL', async () => {
    const rows = await query<{ column_name: string; is_nullable: string }>(
      `SELECT column_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'OrderLine'`,
    );
    const nullable = new Map(rows.map((r) => [r.column_name, r.is_nullable]));
    for (const column of DM02_SNAPSHOT_COLUMNS) {
      expect(nullable.has(column), `OrderLine.${column} must exist`).toBe(true);
      expect(nullable.get(column), `OrderLine.${column} must be NOT NULL`).toBe('NO');
    }
    // The four snapshot columns that do NOT end in Snapshot kept canon DM-02's spelling —
    // no …Snapshot rename slipped in beside them.
    for (const renamed of [
      'unitPriceMinorSnapshot',
      'currencySnapshot',
      'taxRatePctSnapshot',
      'taxAmountMinorSnapshot',
    ]) {
      expect(nullable.has(renamed), `${renamed} must NOT exist`).toBe(false);
    }
  });

  it('given Order, when reading information_schema.columns, then billingAddressSnapshotJson and shippingAddressSnapshotJson are jsonb NOT NULL (AC 4)', async () => {
    const rows = await query<{ column_name: string; udt_name: string; is_nullable: string }>(
      `SELECT column_name, udt_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'Order'
         AND column_name IN ('billingAddressSnapshotJson', 'shippingAddressSnapshotJson')`,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.udt_name, row.column_name).toBe('jsonb');
      expect(row.is_nullable, row.column_name).toBe('NO');
    }
  });
});

describe('DM-01 across the eight order/payment tables (phase 5c AC 6, AC 7)', () => {
  it('given every column ending in Minor, when reading information_schema.columns, then each is bigint and the set is exactly the thirteen expected', async () => {
    const rows = await query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1) AND column_name LIKE '%Minor'`,
      [[...ORDER_PAYMENT_TABLES]],
    );
    for (const row of rows) {
      expect(row.data_type, `${row.table_name}.${row.column_name} must be bigint`).toBe('bigint');
    }
    expect(rows.map((r) => `${r.table_name}.${r.column_name}`).sort()).toEqual([
      'Coupon.minSubtotalMinor',
      'Coupon.valueMinor',
      'GiftCard.balanceMinor',
      'GiftCard.initialValueMinor',
      'Order.discountMinor',
      'Order.shippingMinor',
      'Order.subtotalMinor',
      'Order.taxMinor',
      'Order.totalMinor',
      'OrderLine.taxAmountMinor',
      'OrderLine.unitPriceMinor',
      'Payment.amountMinor',
      'Refund.amountMinor',
    ]);
  });

  it('given the eight tables, when reading information_schema.columns, then the ONLY float-family columns are OrderLine.taxRatePct numeric(5,2) and Payment.fxRate numeric(18,8) — both rates, not money (AC 7: DM-01’s real perimeter)', async () => {
    const rows = await query<{
      table_name: string;
      column_name: string;
      data_type: string;
      numeric_precision: number | null;
      numeric_scale: number | null;
    }>(
      `SELECT table_name, column_name, data_type, numeric_precision, numeric_scale
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1)
         AND data_type IN ('numeric', 'real', 'double precision', 'money')
       ORDER BY table_name, column_name`,
      [[...ORDER_PAYMENT_TABLES]],
    );
    expect(
      rows.map(
        (r) =>
          `${r.table_name}.${r.column_name} ${r.data_type}(${r.numeric_precision},${r.numeric_scale})`,
      ),
    ).toEqual(['OrderLine.taxRatePct numeric(5,2)', 'Payment.fxRate numeric(18,8)']);
  });
});

describe('the two DM-11 idempotency keys (phase 5c AC 8 — canon #16/#17 outrank PRD §20.4.5, which omits both)', () => {
  it('given Payment.idempotencyKey and Refund.idempotencyKey, when reading information_schema.columns, then both are text NOT NULL', async () => {
    const rows = await query<{ table_name: string; udt_name: string; is_nullable: string }>(
      `SELECT table_name, udt_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'idempotencyKey'
       ORDER BY table_name`,
    );
    // Phase 32b adds a THIRD `idempotencyKey`, on `"AuditLog"`, and it is a different animal:
    // DM-11's two are OUTBOUND MONEY keys, server-generated and NOT NULL, and they are what
    // makes a retried capture or refund safe. The ledger's is 05 §10.3's CLIENT-SUPPLIED
    // correlation value — nullable, scoped per (actorId, action, key), and never a privilege.
    // It is listed here so the difference is stated rather than discovered.
    expect(rows.map((r) => `${r.table_name} ${r.udt_name} ${r.is_nullable}`)).toEqual([
      'AuditLog text YES',
      'Payment text NO',
      'Refund text NO',
    ]);
  });
});

describe('Order.orderNumber is a human code, never a uuid (phase 5c AC 11 — DM-03)', () => {
  it('given Order.orderNumber, when reading information_schema.columns, then it is text, has NO default, and carries uq_order_order_number', async () => {
    const rows = await query<{ udt_name: string; column_default: string | null }>(
      `SELECT udt_name, column_default FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'Order' AND column_name = 'orderNumber'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.udt_name).toBe('text');
    expect(rows[0]!.column_default).toBeNull(); // minting is nextHumanCode's act, never the DB's
    const uniques = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint
       WHERE contype = 'u' AND conrelid = '"Order"'::regclass`,
    );
    expect(uniques.map((r) => r.conname)).toEqual(['uq_order_order_number']);
  });

  // The "nextHumanCode(tx, 'ORDER') produces a value the column accepts" half of AC 11
  // lives in tests/db/human-codes.test.ts: it burns order_number_seq, and the 5a
  // 1,000-code test in that file asserts ABSOLUTE numbers after a RESTART — a burn from a
  // parallel test file corrupts it (the 5b trap). Same file ⇒ sequential ⇒ no race.
});

/** Phase 5d (migrations 0016/0017) — the last nine tables of phase 5. */
const FULFILMENT_ENGAGEMENT_TABLES = [
  'COA',
  'CommissionRequest',
  'EnquiryMessage',
  'ProductionUpdate',
  'Return',
  'Review',
  'Shipment',
  'ShipmentLine',
  'WaitlistEntry',
] as const;

const SOFT_DELETABLE_FULFILMENT_ENGAGEMENT_TABLES = FULFILMENT_ENGAGEMENT_TABLES.filter(
  (t) => t !== 'ShipmentLine',
);

/** The exact 32-table list of phase 5d §2.6 item 1 — phase 5, complete. */
const PHASE_5_TABLES = [
  'Cart',
  'CartLine',
  'Reservation',
  'Order',
  'OrderLine',
  'Coupon',
  'CouponRedemption',
  'GiftNote',
  'GiftCard',
  'Payment',
  'Refund',
  'Shipment',
  'ShipmentLine',
  'Return',
  'ProductionUpdate',
  'COA',
  'Customer',
  'Address',
  'Session',
  'Wishlist',
  'WishlistItem',
  'WaitlistEntry',
  'Review',
  'EnquiryMessage',
  'CommissionRequest',
  'Setting',
  'WebhookEvent',
  'AlertEvent',
  'ConsentRecord',
  'AdminUser',
  'AdminCredential',
  'AdminRecoveryCode',
] as const;

/**
 * Canon §8.2 #1–#43, mapped entity-by-entity to the table(s) that carry it. #40
 * (ContentDocument) is Sanity and has NO table — the one documented exception. Four
 * entities carry a companion join/child table (#8 CollectionMember, #18 ShipmentLine,
 * #20 CouponRedemption, #26 WishlistItem). 13 phase-4 tables + AuditLog (phase 3) + the
 * 32 phase-5 tables = 46.
 */
const CANON_ENTITY_TABLES: Record<string, string[]> = {
  '1 Product': ['Product'],
  '2 ProductVariant': ['ProductVariant'],
  '3 InventoryItem': ['InventoryItem'],
  '4 Piece': ['Piece'],
  '5 Category': ['Category'],
  '6 Tag': ['Tag'],
  '7 ProductTag': ['ProductTag'],
  '8 Collection': ['Collection', 'CollectionMember'],
  '9 Media': ['Media'],
  '10 Redirect': ['Redirect'],
  '11 Cart': ['Cart'],
  '12 CartLine': ['CartLine'],
  '13 Reservation': ['Reservation'],
  '14 Order': ['Order'],
  '15 OrderLine': ['OrderLine'],
  '16 Payment': ['Payment'],
  '17 Refund': ['Refund'],
  '18 Shipment': ['Shipment', 'ShipmentLine'],
  '19 Return': ['Return'],
  '20 Coupon': ['Coupon', 'CouponRedemption'],
  '21 GiftCard': ['GiftCard'],
  '22 GiftNote': ['GiftNote'],
  '23 Customer': ['Customer'],
  '24 Address': ['Address'],
  '25 Session': ['Session'],
  '26 Wishlist': ['Wishlist', 'WishlistItem'],
  '27 WaitlistEntry': ['WaitlistEntry'],
  '28 Review': ['Review'],
  '29 CommissionRequest': ['CommissionRequest'],
  '30 EnquiryMessage': ['EnquiryMessage'],
  '31 ProductionUpdate': ['ProductionUpdate'],
  '32 COA': ['COA'],
  '33 AdminUser': ['AdminUser'],
  '34 AdminCredential': ['AdminCredential'],
  '35 AuditLog': ['AuditLog'],
  '36 AlertEvent': ['AlertEvent'],
  '37 WebhookEvent': ['WebhookEvent'],
  '38 Setting': ['Setting'],
  '39 ConsentRecord': ['ConsentRecord'],
  '40 ContentDocument': [], // Sanity — words only (DM-10); deliberately NO table
  '41 VariantPrice': ['VariantPrice'],
  '42 Edition': ['Edition'],
  '43 AdminRecoveryCode': ['AdminRecoveryCode'],
  // Phase 9a: the PRD §11.5.5.1 capacity ledger — PROPOSED canon entity X-22, created early
  // and read-only (the writers are phases 20/24/36). Flagged for the Lead PM; if X-22 is
  // ratified this row gets its canon number.
  'X-22 CapacityBooking (proposed)': ['CapacityBooking'],
  // Phase 14e: NOT a canon entity and deliberately never proposed as one — infrastructure, not
  // domain. It is the Postgres fallback tier of the fail-closed enquiry rate limiter
  // (§19.11.1: "if Redis is unreachable, we fall back to a Postgres counter"). It holds a
  // bucket key (an IP, or a SHA-256 of a lowercased email — never an address), a window start
  // and a count. Listed here so the "no public table is unaccounted for" sweep stays exhaustive.
  'INFRA RateLimitCounter (not a canon entity)': ['RateLimitCounter'],
  // Phase 30b: the same class of thing, on the ADMIN origin — the Postgres fallback tier of the
  // fail-closed admin sign-in limiter (SEC-235…SEC-238). An operational counter, prunable, and
  // never an audit record. Listed here to keep the sweep exhaustive, not to claim entity-hood.
  'INFRA AdminSignInAttempt (not a canon entity)': ['AdminSignInAttempt'],
  // Phase 35a: the 1:1 child-safety record for a Product (PRD §6.10.2 / canon §4.5 TSG-01;
  // OQ-15's decision + audit trail). A support table hanging off Product, not its own canon
  // §8.2 entity. Listed to keep the sweep exhaustive.
  'SUPPORT ProductToySafety (phase 35a, PRD §6.10.2)': ['ProductToySafety'],
  // Phase 35a: the resumable-upload staging table (append-only scratch space). Not a canon
  // entity — a staged upload becomes a Media row in 35e only once alt text validates (NN-03).
  'INFRA MediaUpload (phase 35a staging, not a canon entity)': ['MediaUpload'],
};

describe('the nine fulfilment/engagement tables exist (phase 5d AC 2)', () => {
  it('given migrations 0016/0017, when reading information_schema.tables, then all nine exist', async () => {
    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [[...FULFILMENT_ENGAGEMENT_TABLES]],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...FULFILMENT_ENGAGEMENT_TABLES]);
  });

  it.each([...SOFT_DELETABLE_FULFILMENT_ENGAGEMENT_TABLES])(
    'given table %s, when reading its columns, then it carries all seven universal columns',
    async (tableName) => {
      const rows = await query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [tableName],
      );
      const columns = rows.map((r) => r.column_name);
      for (const universal of UNIVERSAL_COLUMNS) {
        expect(columns, `${tableName} is missing ${universal}`).toContain(universal);
      }
    },
  );

  it('given ShipmentLine (the documented join-table exception, PRD §20.4.3), when reading its columns, then it is exactly shipmentId + orderLineId + quantity + createdAt — no id, no soft-delete trio, no version, no updatedAt (AC 3)', async () => {
    const rows = await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'ShipmentLine'`,
    );
    expect(rows.map((r) => r.column_name).sort()).toEqual([
      'createdAt',
      'orderLineId',
      'quantity',
      'shipmentId',
    ]);
  });

  it('given ShipmentLine, when reading pg_constraint, then its PK is the composite (shipmentId, orderLineId) — it has no id (AC 3)', async () => {
    const rows = await query<{ conname: string; def: string }>(
      `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE contype = 'p' AND conrelid = '"ShipmentLine"'::regclass`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.conname).toBe('ShipmentLine_shipmentId_orderLineId_pk');
    expect(rows[0]!.def).toBe('PRIMARY KEY ("shipmentId", "orderLineId")');
  });

  it('given the eight soft-deletable tables, when reading pg_trigger, then each has its set_updated_at trigger and ShipmentLine has none', async () => {
    const rows = await query<{ tgname: string; table_name: string }>(
      `SELECT t.tgname, c.relname AS table_name
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND t.tgname LIKE 'trg\\_set\\_updated\\_at\\_%'
          AND c.relname = ANY($1)`,
      [[...FULFILMENT_ENGAGEMENT_TABLES]],
    );
    expect(rows.map((r) => r.tgname).sort()).toEqual([
      'trg_set_updated_at_coa',
      'trg_set_updated_at_commission_request',
      'trg_set_updated_at_enquiry_message',
      'trg_set_updated_at_production_update',
      'trg_set_updated_at_return',
      'trg_set_updated_at_review',
      'trg_set_updated_at_shipment',
      'trg_set_updated_at_waitlist_entry',
    ]);
    expect(rows.some((r) => r.table_name === 'ShipmentLine')).toBe(false);
  });
});

describe('phase 5 is complete — the whole-of-phase-5 sweep (phase 5d §2.6)', () => {
  it('given the exact §2.6 list, when reading information_schema.tables, then all 32 phase-5 tables exist (item 1 / AC 2)', async () => {
    expect(PHASE_5_TABLES).toHaveLength(32);
    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [[...PHASE_5_TABLES]],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...PHASE_5_TABLES].sort());
  });

  it('given canon §8.2 #1–#43, when diffed against information_schema.tables, then every entity has its table, ContentDocument (#40) alone excepted, and NO public table is unaccounted for (item 2 / AC 2)', async () => {
    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
         AND table_name <> '__drizzle_migrations'`,
    );
    const actual = rows.map((r) => r.table_name);
    const expected = Object.values(CANON_ENTITY_TABLES).flat();
    // Every canon entity's table exists…
    for (const [entity, tables] of Object.entries(CANON_ENTITY_TABLES)) {
      for (const tableName of tables) {
        expect(actual, `canon #${entity} is missing its table ${tableName}`).toContain(tableName);
      }
    }
    // …ContentDocument has none…
    expect(actual).not.toContain('ContentDocument');
    // …and the diff is empty in BOTH directions: nothing missing, nothing unaccounted.
    expect(actual.sort()).toEqual(expected.sort());
    // 13 (phase 4) + AuditLog (phase 3) + 32 (phase 5) + CapacityBooking (phase 9a, X-22)
    // + RateLimitCounter (phase 14e — infrastructure, not a canon entity)
    // + AdminSignInAttempt (phase 30b — likewise infrastructure)
    // + ProductToySafety + MediaUpload (phase 35a — support/staging, migration 0027)
    expect(actual).toHaveLength(51);
  });

  it('given every public table, when checked for the universal columns, then only the documented exceptions lack them: AuditLog + WebhookEvent (append-only) and the four join tables of PRD §20.4.3 (item 3)', async () => {
    const rows = await query<{ table_name: string }>(
      `SELECT t.table_name
         FROM information_schema.tables t
        WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
          AND t.table_name <> '__drizzle_migrations'
          AND NOT (
            EXISTS (SELECT 1 FROM information_schema.columns c
                     WHERE c.table_schema = 'public' AND c.table_name = t.table_name
                       AND c.column_name = 'deletedAt')
            AND EXISTS (SELECT 1 FROM information_schema.columns c
                     WHERE c.table_schema = 'public' AND c.table_name = t.table_name
                       AND c.column_name = 'deletedBy')
            AND EXISTS (SELECT 1 FROM information_schema.columns c
                     WHERE c.table_schema = 'public' AND c.table_name = t.table_name
                       AND c.column_name = 'deleteReason')
            AND EXISTS (SELECT 1 FROM information_schema.columns c
                     WHERE c.table_schema = 'public' AND c.table_name = t.table_name
                       AND c.column_name = 'version')
          )`,
    );
    // The phase file's §2.6 item 3 names four exceptions (AuditLog, WebhookEvent,
    // ShipmentLine, CouponRedemption); PRD §20.4.3 also lists phase 4's two join tables
    // (ProductTag, CollectionMember) as createdAt-only — six documented there, plus phase
    // 9a's CapacityBooking: a ledger whose rows are RELEASED (releasedAt), never
    // soft-deleted (PRD §11.5.5.1 — DM-04: the history is the evidence), so it carries
    // exactly the PRD column list and no soft-delete machinery. Phase 14e adds an eighth:
    // RateLimitCounter is infrastructure, not domain — there is nothing to soft-delete, nothing
    // to version and no `deletedBy` actor, and its composite primary key IS its identity. Phase
    // 30b adds a ninth for the same reason: AdminSignInAttempt is the admin origin's operational
    // sign-in counter — prunable infrastructure, never a business record and never an audit one.
    // Phase 35a adds a tenth: MediaUpload is append-only staging scratch (id + createdAt only) —
    // a staged upload becomes a Media row in 35e once alt text validates. (ProductToySafety is
    // NOT here — it carries the full soft-delete + version machinery, only the surrogate `id` is
    // dropped because productId is its primary key.)
    expect(rows.map((r) => r.table_name).sort()).toEqual([
      'AdminSignInAttempt',
      'AuditLog',
      'CapacityBooking',
      'CollectionMember',
      'CouponRedemption',
      'MediaUpload',
      'ProductTag',
      'RateLimitCounter',
      'ShipmentLine',
      'WebhookEvent',
    ]);
  });

  it('given the five customer-facing identifier columns, when reading information_schema.columns, then every one is text — and Cart.token stays uuid (item 4 / AC 8)', async () => {
    const rows = await query<{ table_name: string; column_name: string; udt_name: string }>(
      `SELECT table_name, column_name, udt_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (table_name, column_name) IN (
           ('Order', 'orderNumber'), ('Piece', 'pieceCode'),
           ('CommissionRequest', 'commissionRef'), ('COA', 'coaNumber'),
           ('Edition', 'editionCode'), ('Cart', 'token'),
           ('Session', 'tokenHash'), ('GiftCard', 'codeHash')
         )`,
    );
    const byColumn = new Map(rows.map((r) => [`${r.table_name}.${r.column_name}`, r.udt_name]));
    expect(byColumn.size).toBe(8);
    // DM-03: never a UUID in a URL, an email or on paper.
    expect(byColumn.get('Order.orderNumber')).toBe('text');
    expect(byColumn.get('Piece.pieceCode')).toBe('text');
    expect(byColumn.get('CommissionRequest.commissionRef')).toBe('text');
    expect(byColumn.get('COA.coaNumber')).toBe('text');
    expect(byColumn.get('Edition.editionCode')).toBe('text');
    // The one deliberate uuid: an opaque HttpOnly cookie value, never rendered, never in a URL.
    expect(byColumn.get('Cart.token')).toBe('uuid');
    // Hashes, never plaintext.
    expect(byColumn.get('Session.tokenHash')).toBe('text');
    expect(byColumn.get('GiftCard.codeHash')).toBe('text');
  });

  it('given CommissionRequest.commissionRef and COA.coaNumber, when read, then both are text NOT NULL UNIQUE with NO DB default — nextHumanCode is their only producer (AC 7)', async () => {
    const columns = await query<{
      table_name: string;
      udt_name: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `SELECT table_name, udt_name, is_nullable, column_default FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (table_name, column_name) IN
             (('CommissionRequest', 'commissionRef'), ('COA', 'coaNumber'))`,
    );
    expect(columns).toHaveLength(2);
    for (const column of columns) {
      expect(column.udt_name, column.table_name).toBe('text');
      expect(column.is_nullable, column.table_name).toBe('NO');
      expect(column.column_default, column.table_name).toBeNull();
    }
    const uniques = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint
       WHERE contype = 'u'
         AND conname IN ('uq_commission_request_commission_ref', 'uq_coa_coa_number')`,
    );
    expect(uniques.map((r) => r.conname).sort()).toEqual([
      'uq_coa_coa_number',
      'uq_commission_request_commission_ref',
    ]);
  });

  it('given EVERY column in the database ending in Minor, when read, then each is bigint — and the only float-family columns anywhere are the two 5c rates plus phase 4’s whitelisted Product.hoursToMake (item 5 / AC 12)', async () => {
    const minor = await query<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name LIKE '%Minor'`,
    );
    expect(minor.length).toBeGreaterThanOrEqual(20); // the sweep saw the whole database, not a subset
    for (const row of minor) {
      expect(row.data_type, `${row.table_name}.${row.column_name} must be bigint (DM-01)`).toBe(
        'bigint',
      );
    }
    const floats = await query<{
      table_name: string;
      column_name: string;
      data_type: string;
      numeric_precision: number | null;
      numeric_scale: number | null;
    }>(
      `SELECT table_name, column_name, data_type, numeric_precision, numeric_scale
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND data_type IN ('numeric', 'real', 'double precision', 'money')
       ORDER BY table_name, column_name`,
    );
    expect(
      floats.map(
        (r) =>
          `${r.table_name}.${r.column_name} ${r.data_type}(${r.numeric_precision},${r.numeric_scale})`,
      ),
    ).toEqual([
      // The two permitted rates of phase 5 (5c) — rates, not money.
      'OrderLine.taxRatePct numeric(5,2)',
      'Payment.fxRate numeric(18,8)',
      // Phase 4's hours-to-make — a rate, not money, and not phase 5's. Whitelisted
      // explicitly (phase 5d §2.6 item 5) rather than weakening the sweep.
      'Product.hoursToMake numeric(5,1)',
    ]);
  });

  it('given the Order ↔ CommissionRequest cycle, when reading pg_constraint, then all three AC 9 FKs exist, NO ACTION on delete and update', async () => {
    const rows = await query<{ conname: string; confdeltype: string; confupdtype: string }>(
      `SELECT conname, confdeltype, confupdtype FROM pg_constraint
       WHERE contype = 'f'
         AND conname IN ('fk_order_commissionrequestid',
                         'fk_commissionrequest_depositorderid',
                         'fk_commissionrequest_balanceorderid')`,
    );
    expect(rows.map((r) => r.conname).sort()).toEqual([
      'fk_commissionrequest_balanceorderid',
      'fk_commissionrequest_depositorderid',
      'fk_order_commissionrequestid',
    ]);
    for (const row of rows) {
      expect(row.confdeltype, row.conname).toBe('a'); // a = NO ACTION
      expect(row.confupdtype, row.conname).toBe('a');
    }
  });
});
