import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 5b acceptance (§5 AC 3–7, AC 10; §6) — every customer/cart constraint of migrations
 * 0012/0013, proven against the REAL database with the app not running. Each refusal asserts
 * the POSTGRES error (the constraint or index name the server reports), never a JS throw;
 * each partial-unique case also proves its must-succeed counterpart — the predicate is the
 * point.
 *
 * Parallel-safe by construction: every test mints its own fixtures (uuid-suffixed emails,
 * tokens, share tokens) and deletes its own rows. No TRUNCATE, ever.
 */

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

/** Runs a statement Postgres must refuse, and asserts WHICH constraint/index refused it. */
async function expectRefusedBy(constraintName: string, text: string, params: unknown[] = []) {
  let caught: { code?: string; constraint?: string; message?: string } | undefined;
  try {
    await pools.poolUnpooled.query(text, params);
  } catch (error) {
    caught = error as { code?: string; constraint?: string; message?: string };
  }
  expect(caught, `expected Postgres to refuse via ${constraintName}`).toBeDefined();
  expect(caught?.constraint, caught?.message).toBe(constraintName);
}

async function makeCustomer() {
  const id = newId();
  const suffix = newId();
  await query(
    `INSERT INTO "Customer" ("id", "email", "locale", "isTrade", "lifetimeValueMinor")
     VALUES ($1, $2, 'en-IN', false, 0)`,
    [id, `meera-${suffix}@example.test`],
  );
  return {
    id,
    suffix,
    cleanup: () => query(`DELETE FROM "Customer" WHERE "id" = $1`, [id]),
  };
}

async function makeCart(customerId: string | null = null) {
  const id = newId();
  const token = newId();
  await query(
    `INSERT INTO "Cart" ("id", "token", "customerId", "currency", "isGift", "expiresAt")
     VALUES ($1, $2, $3, 'INR', false, now() + interval '30 days')`,
    [id, token, customerId],
  );
  return {
    id,
    token,
    cleanup: () => query(`DELETE FROM "Cart" WHERE "id" = $1`, [id]),
  };
}

const INSERT_RESERVATION = `
  INSERT INTO "Reservation" ("id", "cartId", "variantId", "pieceId", "quantity", "expiresAt", "status")
  VALUES ($1, $2, $3, $4, 1, now() + interval '20 minutes', $5)`;

const INSERT_CART_LINE = `
  INSERT INTO "CartLine" ("id", "cartId", "variantId", "quantity", "unitPriceMinorAtAdd", "lineAvailabilityType")
  VALUES ($1, $2, $3, $4, 840000, 'ONE_OF_A_KIND')`;

const INSERT_ADDRESS = `
  INSERT INTO "Address" ("id", "customerId", "label", "name", "line1", "city",
                         "stateOrProvince", "postalCode", "countryCode", "isDefault", "isRecipientAddress")
  VALUES ($1, $2, 'Home', 'Meera R', '12 Lake Road', 'Bengaluru', 'KA', '560001', 'IN', $3, false)`;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('one live Reservation per Piece (AC 3 — NN-04, uq_reservation_pieceid_active)', () => {
  it('given an ACTIVE Reservation on a Piece, when a second ACTIVE row targets the same pieceId, then Postgres refuses with 23505 naming uq_reservation_pieceid_active — and a RELEASED row on the same pieceId is accepted', async () => {
    const fixture = await makeProductFixture();
    const cart = await makeCart();
    const firstId = newId();
    const releasedId = newId();
    try {
      await query(INSERT_RESERVATION, [
        firstId,
        cart.id,
        fixture.ids.variantId,
        fixture.ids.pieceId,
        'ACTIVE',
      ]);

      // The guard the whole reservation engine (phase 20) leans on.
      let caught: { code?: string; constraint?: string; message?: string } | undefined;
      try {
        await pools.poolUnpooled.query(INSERT_RESERVATION, [
          newId(),
          cart.id,
          fixture.ids.variantId,
          fixture.ids.pieceId,
          'ACTIVE',
        ]);
      } catch (error) {
        caught = error as { code?: string; constraint?: string; message?: string };
      }
      expect(caught, 'the second ACTIVE reservation must be refused').toBeDefined();
      expect(caught?.code).toBe('23505');
      expect(caught?.constraint).toBe('uq_reservation_pieceid_active');

      // The index is partial, and that is the point: a non-ACTIVE second row is legal.
      await query(INSERT_RESERVATION, [
        releasedId,
        cart.id,
        fixture.ids.variantId,
        fixture.ids.pieceId,
        'RELEASED',
      ]);
    } finally {
      await query(`DELETE FROM "Reservation" WHERE "id" = ANY($1)`, [[firstId, releasedId]]);
      await cart.cleanup();
      await fixture.cleanup();
    }
  });

  it('given an ACTIVE Reservation set to RELEASED, when a new ACTIVE row targets the same pieceId, then it is accepted — release reopens the Piece', async () => {
    const fixture = await makeProductFixture();
    const cart = await makeCart();
    const firstId = newId();
    const secondId = newId();
    try {
      await query(INSERT_RESERVATION, [
        firstId,
        cart.id,
        fixture.ids.variantId,
        fixture.ids.pieceId,
        'ACTIVE',
      ]);
      await query(`UPDATE "Reservation" SET "status" = 'RELEASED' WHERE "id" = $1`, [firstId]);
      await query(INSERT_RESERVATION, [
        secondId,
        cart.id,
        fixture.ids.variantId,
        fixture.ids.pieceId,
        'ACTIVE',
      ]);
    } finally {
      await query(`DELETE FROM "Reservation" WHERE "id" = ANY($1)`, [[firstId, secondId]]);
      await cart.cleanup();
      await fixture.cleanup();
    }
  });
});

describe('CartLine.quantity must be positive (AC 4 — chk_cartline_quantity_positive)', () => {
  it('given a CartLine with quantity 0, when inserted, then chk_cartline_quantity_positive refuses it', async () => {
    const fixture = await makeProductFixture();
    const cart = await makeCart();
    try {
      await expectRefusedBy('chk_cartline_quantity_positive', INSERT_CART_LINE, [
        newId(),
        cart.id,
        fixture.ids.variantId,
        0,
      ]);
    } finally {
      await cart.cleanup();
      await fixture.cleanup();
    }
  });

  it('given a CartLine with quantity -1, when inserted, then chk_cartline_quantity_positive refuses it', async () => {
    const fixture = await makeProductFixture();
    const cart = await makeCart();
    try {
      await expectRefusedBy('chk_cartline_quantity_positive', INSERT_CART_LINE, [
        newId(),
        cart.id,
        fixture.ids.variantId,
        -1,
      ]);
    } finally {
      await cart.cleanup();
      await fixture.cleanup();
    }
  });
});

describe('the customer/cart UNIQUEs (AC 5, AC 6)', () => {
  it('given a Cart, when a second Cart reuses its token, then uq_cart_token refuses it', async () => {
    const cart = await makeCart();
    try {
      await expectRefusedBy(
        'uq_cart_token',
        `INSERT INTO "Cart" ("id", "token", "currency", "isGift", "expiresAt")
         VALUES ($1, $2, 'INR', false, now() + interval '30 days')`,
        [newId(), cart.token],
      );
    } finally {
      await cart.cleanup();
    }
  });

  it('given a Customer with a Wishlist, when a second Wishlist is created for them, then uq_wishlist_customer_id refuses it — one list per Customer at v1 (OQ-09)', async () => {
    const customer = await makeCustomer();
    const wishlistId = newId();
    try {
      await query(
        `INSERT INTO "Wishlist" ("id", "customerId", "shareToken", "isPublic")
         VALUES ($1, $2, $3, false)`,
        [wishlistId, customer.id, `share-${customer.suffix}-1`],
      );
      await expectRefusedBy(
        'uq_wishlist_customer_id',
        `INSERT INTO "Wishlist" ("id", "customerId", "shareToken", "isPublic")
         VALUES ($1, $2, $3, false)`,
        [newId(), customer.id, `share-${customer.suffix}-2`],
      );
    } finally {
      await query(`DELETE FROM "Wishlist" WHERE "id" = $1`, [wishlistId]);
      await customer.cleanup();
    }
  });

  it('given a WishlistItem, when the same (wishlistId, productId) pair is added again, then uq_wishlist_item_wishlist_id_product_id refuses it', async () => {
    const fixture = await makeProductFixture();
    const customer = await makeCustomer();
    const wishlistId = newId();
    const itemId = newId();
    try {
      await query(
        `INSERT INTO "Wishlist" ("id", "customerId", "shareToken", "isPublic")
         VALUES ($1, $2, $3, false)`,
        [wishlistId, customer.id, `share-${customer.suffix}`],
      );
      await query(
        `INSERT INTO "WishlistItem" ("id", "wishlistId", "productId") VALUES ($1, $2, $3)`,
        [itemId, wishlistId, fixture.ids.productId],
      );
      await expectRefusedBy(
        'uq_wishlist_item_wishlist_id_product_id',
        `INSERT INTO "WishlistItem" ("id", "wishlistId", "productId") VALUES ($1, $2, $3)`,
        [newId(), wishlistId, fixture.ids.productId],
      );
    } finally {
      await query(`DELETE FROM "WishlistItem" WHERE "id" = $1`, [itemId]);
      await query(`DELETE FROM "Wishlist" WHERE "id" = $1`, [wishlistId]);
      await customer.cleanup();
      await fixture.cleanup();
    }
  });

  it('given a Customer at Meera@example, when meera@example signs up, then uq_customer_email refuses it with 23505 — email is really citext (AC 6)', async () => {
    const customer = await makeCustomer();
    try {
      let caught: { code?: string; constraint?: string; message?: string } | undefined;
      try {
        // Same address, different case — citext makes it the same customer.
        await pools.poolUnpooled.query(
          `INSERT INTO "Customer" ("id", "email", "locale", "isTrade", "lifetimeValueMinor")
           VALUES ($1, $2, 'en-IN', false, 0)`,
          [newId(), `MEERA-${customer.suffix}@EXAMPLE.TEST`],
        );
      } catch (error) {
        caught = error as { code?: string; constraint?: string; message?: string };
      }
      expect(caught, 'the case-differing duplicate email must be refused').toBeDefined();
      expect(caught?.code).toBe('23505');
      expect(caught?.constraint).toBe('uq_customer_email');
    } finally {
      await customer.cleanup();
    }
  });
});

describe('at most one default Address per customer (AC 7 — uq_address_customerid_default)', () => {
  it('given a default Address, when a second default is added for the same customer, then uq_address_customerid_default refuses it', async () => {
    const customer = await makeCustomer();
    const firstId = newId();
    try {
      await query(INSERT_ADDRESS, [firstId, customer.id, true]);
      await expectRefusedBy('uq_address_customerid_default', INSERT_ADDRESS, [
        newId(),
        customer.id,
        true,
      ]);
    } finally {
      await query(`DELETE FROM "Address" WHERE "id" = $1`, [firstId]);
      await customer.cleanup();
    }
  });

  it('given two NON-default Addresses for one customer, when inserted, then both are accepted — the partial predicate is the point', async () => {
    const customer = await makeCustomer();
    const firstId = newId();
    const secondId = newId();
    try {
      await query(INSERT_ADDRESS, [firstId, customer.id, false]);
      await query(INSERT_ADDRESS, [secondId, customer.id, false]);
      const rows = await query<{ count: string }>(
        `SELECT count(*) AS count FROM "Address" WHERE "customerId" = $1`,
        [customer.id],
      );
      expect(rows[0]!.count).toBe('2');
    } finally {
      await query(`DELETE FROM "Address" WHERE "id" = ANY($1)`, [[firstId, secondId]]);
      await customer.cleanup();
    }
  });
});

describe('nothing cascades (AC 10 — DM-04)', () => {
  it('given a Cart that still has a CartLine, when the Cart is hard-DELETEd (as owner — the app role has no DELETE at all), then Postgres refuses with 23503 naming fk_cart_line_cart_id', async () => {
    const fixture = await makeProductFixture();
    const cart = await makeCart();
    const lineId = newId();
    try {
      await query(INSERT_CART_LINE, [lineId, cart.id, fixture.ids.variantId, 1]);
      let caught: { code?: string; constraint?: string; message?: string } | undefined;
      try {
        await pools.poolUnpooled.query(`DELETE FROM "Cart" WHERE "id" = $1`, [cart.id]);
      } catch (error) {
        caught = error as { code?: string; constraint?: string; message?: string };
      }
      expect(caught, 'the DELETE must be refused').toBeDefined();
      expect(caught?.code).toBe('23503');
      expect(caught?.constraint).toBe('fk_cart_line_cart_id');
    } finally {
      await query(`DELETE FROM "CartLine" WHERE "id" = $1`, [lineId]);
      await cart.cleanup();
      await fixture.cleanup();
    }
  });
});
