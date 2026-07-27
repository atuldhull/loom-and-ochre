import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { universalColumns } from './_columns';
import { productVariant } from './catalogue';

/**
 * InventoryItem (PRD §20.4.4 #3) — the stock row behind a variant. Internal language only.
 *
 * DM-07 applies in full — decrements happen only inside the order-placement transaction,
 * under SELECT … FOR UPDATE on this row; that write path is phase 5's. The CHECKs below are
 * what the decrement leans on: the DB, not the app, is the last line of defence (NN-04).
 */
export const inventoryItem = pgTable(
  'InventoryItem',
  {
    ...universalColumns,
    variantId: uuid('variantId').notNull(),
    quantity: integer('quantity').notNull(),
    reservedQuantity: integer('reservedQuantity').notNull(),
    location: text('location').notNull().default('STUDIO'),
    trackInventory: boolean('trackInventory').notNull().default(true), // false only for MADE_TO_ORDER (capacity-gated)
  },
  (table) => [
    foreignKey({
      name: 'fk_inventory_item_variant_id',
      columns: [table.variantId],
      foreignColumns: [productVariant.id],
    }),
    index('idx_inventory_item_variant_id').on(table.variantId),
    // 4b — 1:1 with ProductVariant (DM-08); also PRD §18.12 Q-2/Q-11's lookup.
    unique('uq_inventory_item_variant_id').on(table.variantId),
    // DM-07: CHECK (quantity >= 0) is what the FOR UPDATE decrement leans on.
    check('chk_inventory_item_quantity_non_negative', sql`"quantity" >= 0`),
    check('chk_inventory_item_reserved_quantity_non_negative', sql`"reservedQuantity" >= 0`),
    check('chk_inventory_item_reserved_within_quantity', sql`"reservedQuantity" <= "quantity"`),
  ],
);
