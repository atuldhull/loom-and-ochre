import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Phase 5a AC 6 — the Setting launch defaults (canon #38, NN-07), with their JSON types:
 * the jsonb VALUE TYPE is load-bearing (db/human-codes.ts type-checks the prefix; later
 * phases read the numbers as numbers). node-postgres parses jsonb, so a JSON number arrives
 * as a JS number, a JSON boolean as a boolean, a JSON string as a string and a JSON null as
 * null — typeof is the assertion.
 */

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the Setting launch defaults (AC 6 — canon #38)', () => {
  it('given migrations 0009/0019 and the 10a/14d/14f/34g seed, when reading the GLOBAL rows, then all 31 keys exist with canon values and correct JSON types', async () => {
    const rows = await query<{ key: string; valueJson: unknown; scope: string }>(
      `SELECT "key", "valueJson", "scope" FROM "Setting"
       WHERE "scope" = 'GLOBAL' AND "deletedAt" IS NULL ORDER BY "key"`,
    );
    const byKey = new Map(rows.map((r) => [r.key, r.valueJson]));

    expect([...byKey.keys()].sort()).toEqual([
      'adminLockdown', // 33f — the kill-switch Setting (seedAdminLockdown); sorts before artisanName
      'artisanName', // 10a — the maker card ([ASSUMPTION]: not in FR-ADMIN-021's list)
      'artisanOneLine', // 10a
      'artisanPortraitMediaId', // 10a — media_owner_type has no ARTISAN value; the pointer
      'artisanYearsPractising', // 10a
      'brandName', // 34g — NN-07: the shop name is a Setting, not NEXT_PUBLIC_BRAND_NAME
      'brandTagline', // 34g
      'businessAddress', // 34g — legal pages / terms binding
      'capacitySlotsPerMonth',
      'cartExpiryDays',
      'commissionDepositPercent',
      'defaultLeadTimeDays',
      'deliveryBufferDays', // 9a — NN-07: the §7.6.1 buffer is a Setting, never a literal in core/
      // 14f — the published SLA. FLOW-12.6 REQUIRES this copy to change when the studio misses
      // it, so it can never be a literal in a .ts file; the contact page AND the acknowledgement
      // email both quote this ONE row, so they can never publish different promises.
      'enquirySlaLine',
      'euResponsiblePerson',
      'humanCodePrefix',
      'instagramHandle', // 14d — the Person JSON-LD `sameAs` on /studio (NN-07, never a literal)
      'insuranceProvider',
      'legalEntityName', // 34g — the registered business name that legally binds
      'maintenanceMode',
      'mtoHorizonMonths', // 9a — §11.5.2 step 3's lookahead, provisional 3
      'priceGuardSwingPercent',
      'reservationMinutes',
      'returnWindowDays',
      'studioClosureDates', // 9a — FR-PDP-010's closed days, [] at launch
      'studioEmail', // 14f — the §5.1.24 handoff AND the D2 studio notification's recipient
      'studioHoursLine', // 14f — the hours and the honest caveat, in IST
      'studioLanguages', // 14f — the JSON-LD contactPoint's availableLanguage (§17.11.8)
      'studioPostalAddress', // 14f — structured, so the <address> and the PostalAddress agree
      'studioTown', // 10a
      'taxId', // 34g — GSTIN / tax registration (legal pages, later invoices)
      'whatsappNumber', // 14f — a plain wa.me link; no SDK, no widget (FLOW-12.7)
    ]);

    // 10a — the artisan card's value types (db/repositories/artisan.ts type-checks them).
    expect(typeof byKey.get('artisanName')).toBe('string');
    expect(typeof byKey.get('studioTown')).toBe('string');
    expect(typeof byKey.get('artisanOneLine')).toBe('string');
    expect(typeof byKey.get('artisanYearsPractising')).toBe('number');
    expect(typeof byKey.get('artisanPortraitMediaId')).toBe('string');

    // 14d — the Instagram handle is a bare handle (no `@`, no URL): /studio builds the one
    // canonical profile URL for the Person `sameAs` (E-1) from it.
    expect(typeof byKey.get('instagramHandle')).toBe('string');
    expect(byKey.get('instagramHandle')).not.toMatch(/^@|instagram\.com/);

    // JSON numbers, not strings (canon values).
    expect(byKey.get('returnWindowDays')).toBe(14);
    expect(byKey.get('commissionDepositPercent')).toBe(50);
    expect(byKey.get('reservationMinutes')).toBe(20);
    expect(byKey.get('cartExpiryDays')).toBe(30);
    expect(byKey.get('priceGuardSwingPercent')).toBe(50);
    expect(byKey.get('deliveryBufferDays')).toBe(2); // 9a
    expect(byKey.get('mtoHorizonMonths')).toBe(3); // 9a — provisional (phase file §2.3)
    for (const numberKey of [
      'returnWindowDays',
      'commissionDepositPercent',
      'reservationMinutes',
      'cartExpiryDays',
      'priceGuardSwingPercent',
      'deliveryBufferDays',
      'mtoHorizonMonths',
    ]) {
      expect(typeof byKey.get(numberKey), `${numberKey} must be a JSON number`).toBe('number');
    }

    // A JSON boolean and a JSON string.
    expect(byKey.get('maintenanceMode')).toBe(false);
    expect(typeof byKey.get('maintenanceMode')).toBe('boolean');
    expect(byKey.get('humanCodePrefix')).toBe('LO'); // D3: seed data may say LO; logic never does
    expect(typeof byKey.get('humanCodePrefix')).toBe('string');

    // 9a — a JSON array: the studio's closure ranges, empty at launch (the owner records
    // Diwali/illness in the Console, a later phase).
    expect(byKey.get('studioClosureDates')).toEqual([]);

    // 14f — the contact handoffs. The two copy rows are strings the owner edits with no deploy
    // (NN-07, FLOW-12.6); the WhatsApp number is DIGITS ONLY, because `wa.me` takes no `+` and
    // no spaces; the postal address is STRUCTURED so the visible <address> and the JSON-LD
    // `PostalAddress` are built from one value and cannot disagree (SD-B).
    expect(typeof byKey.get('enquirySlaLine')).toBe('string');
    expect(typeof byKey.get('studioHoursLine')).toBe('string');
    expect(typeof byKey.get('studioEmail')).toBe('string');
    expect(byKey.get('whatsappNumber')).toMatch(/^\d+$/);
    expect(byKey.get('studioLanguages')).toEqual(['en', 'hi']);
    const postal = byKey.get('studioPostalAddress') as Record<string, unknown>;
    expect(postal['addressLocality']).toBe('Kangra');
    expect(postal['addressCountry']).toBe('IN');
    // §17.11.8: a maker working from home publishes the city and state, and NO street line.
    expect(postal['streetAddress']).toBeNull();

    // JSON null: the two [BLOCKED] rows (OQ-04, OQ-13), plus the two unspecified-value keys
    // (insuranceProvider is OQ-21; defaultLeadTimeDays has no canon value — flagged 5a
    // assumptions). Columns are NOT NULL; these are jsonb 'null' VALUES, not SQL NULLs.
    for (const nullKey of [
      'euResponsiblePerson',
      'capacitySlotsPerMonth',
      'insuranceProvider',
      'defaultLeadTimeDays',
    ]) {
      expect(byKey.get(nullKey), `${nullKey} must be JSON null`).toBeNull();
    }
  });

  it('given the seed rows, when re-running migration 0009, then ON CONFLICT keeps them singular — one row per (key, scope)', async () => {
    const rows = await query<{ key: string; n: string }>(
      `SELECT "key", count(*) AS n FROM "Setting" WHERE "scope" = 'GLOBAL' GROUP BY "key" HAVING count(*) > 1`,
    );
    expect(rows).toEqual([]);
  });
});
