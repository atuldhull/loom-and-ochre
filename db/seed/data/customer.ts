import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { customer } from '../../schema/customer';
import { seedId } from '../ids';

/**
 * The one seeded Customer — phase 06d §2.1: Sneha Rao, the repeat-buyer persona (canon §3).
 * PRD §20.8.4's fuller six-customer roster (a Guest with a live cart, an open Return, Priya
 * with a GSTIN, Julian in GBP, an erasure request pending) belongs to the phases that own
 * those flows — 06d deliberately seeds exactly one row.
 */

export const SEED_CUSTOMER = {
  key: 'sneha-rao',
  email: 'sneha@example.com',
  firstName: 'Sneha',
  lastName: 'Rao',
  phone: '+91 98450 12345',
  locale: 'en-IN',
  preferredCurrency: 'INR', // D1: INR is the default display and settlement currency
} as const;

export const seedCustomerId = (): string => seedId('customer', SEED_CUSTOMER.key);

/** Plant (or re-affirm) the one Customer. */
export async function seedCustomers(tx: Tx): Promise<void> {
  await tx
    .insert(customer)
    .values({
      id: seedCustomerId(),
      email: SEED_CUSTOMER.email,
      firstName: SEED_CUSTOMER.firstName,
      lastName: SEED_CUSTOMER.lastName,
      phone: SEED_CUSTOMER.phone,
      acceptsMarketing: false, // never pre-ticked (NN-01)
      marketingConsentAt: null,
      locale: SEED_CUSTOMER.locale,
      preferredCurrency: SEED_CUSTOMER.preferredCurrency,
      defaultAddressId: null, // Address rows are runtime data; the Order carries snapshots (DM-02)
      isTrade: false,
      gstin: null,
      // Derived rollups (canon #23: recomputed by JOB-16 at runtime). Inserted at their
      // zero state here; orders.ts re-derives both from the one Order LO-10001 later in
      // the same transaction, so the seeded end state is honest.
      lifetimeValueMinor: 0n,
      lastOrderAt: null,
      anonymisedAt: null,
    })
    .onConflictDoUpdate({
      target: customer.id,
      set: {
        email: sql`excluded."email"`,
        firstName: sql`excluded."firstName"`,
        lastName: sql`excluded."lastName"`,
        phone: sql`excluded."phone"`,
        acceptsMarketing: sql`excluded."acceptsMarketing"`,
        marketingConsentAt: sql`excluded."marketingConsentAt"`,
        locale: sql`excluded."locale"`,
        preferredCurrency: sql`excluded."preferredCurrency"`,
        defaultAddressId: sql`excluded."defaultAddressId"`,
        isTrade: sql`excluded."isTrade"`,
        gstin: sql`excluded."gstin"`,
        anonymisedAt: sql`excluded."anonymisedAt"`,
        // lifetimeValueMinor and lastOrderAt are deliberately NOT re-affirmed here —
        // orders.ts derives them from the Order graph after it plants LO-10001 (the same
        // second-pass posture as pieces.ts's coaId).
      },
    });
}
