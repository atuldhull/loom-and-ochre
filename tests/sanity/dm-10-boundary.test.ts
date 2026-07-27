import { describe, expect, it } from 'vitest';

import { collectBannedPaths, isBanned, SEQUENCE_FIELDS } from '../../scripts/dm-10-gate';
import { schemaTypes } from '../../sanity/schema';

/**
 * The DM-10 boundary, proven in all three directions (phase 12A §6). The gate is the only
 * thing standing between Sanity and a price; a gate nobody exercises is a comment.
 */
describe('DM-10 CMS boundary gate', () => {
  describe('(a) the real schema passes', () => {
    it('given the shipped schema, when walked, then no banned field is found', () => {
      expect(collectBannedPaths(schemaTypes)).toEqual([]);
    });
  });

  describe('(b) a commercial field fails, and the failure names it', () => {
    it('given a top-level priceMinor, when walked, then it is named', () => {
      const fixture = [
        {
          name: 'FIXTURE_PAGE',
          type: 'document',
          fields: [{ name: 'priceMinor', type: 'number' }],
        },
      ];
      expect(collectBannedPaths(fixture)).toContain('FIXTURE_PAGE.priceMinor');
    });

    it.each([
      'stockQuantity',
      'availabilityType',
      'customerId',
      'orderId',
      'orderNumber',
      'couponCode',
    ])('given a %s field, when walked, then it fails and is named', (field) => {
      const fixture = [
        { name: 'FIXTURE', type: 'document', fields: [{ name: field, type: 'string' }] },
      ];
      const found = collectBannedPaths(fixture);
      expect(found).toContain(`FIXTURE.${field}`);
    });

    it('given a banned field three levels deep (document → object → array member), when walked, then it is still caught', () => {
      const fixture = [
        {
          name: 'DEEP',
          type: 'document',
          fields: [
            {
              name: 'outer',
              type: 'object',
              fields: [
                {
                  name: 'rows',
                  type: 'array',
                  of: [
                    {
                      name: 'row',
                      type: 'object',
                      fields: [{ name: 'priceMinor', type: 'number' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ];
      expect(collectBannedPaths(fixture)).toContain('DEEP.outer.rows[].row.priceMinor');
    });

    it('given a banned field TYPE (not just name), when walked, then it is caught', () => {
      // The gate checks the field TYPE too — a field pointing at a banned custom type fails.
      const fixture = [
        { name: 'T', type: 'document', fields: [{ name: 'legend', type: 'orderStatus' }] },
      ];
      expect(collectBannedPaths(fixture)).toContain('T.legend');
    });
  });

  describe('(c) the homonym exception is exactly two names', () => {
    it('given SEQUENCE_FIELDS, then it holds exactly `order` and `moduleOrder`', () => {
      expect([...SEQUENCE_FIELDS].sort()).toEqual(['moduleOrder', 'order']);
      expect(SEQUENCE_FIELDS.size).toBe(2);
    });

    it('given the exempt `order` and `moduleOrder`, when checked, then they pass', () => {
      expect(isBanned('order', 'number')).toBe(false);
      expect(isBanned('moduleOrder', 'array')).toBe(false);
    });

    it('given order-family entity fields, when checked, then they all still FAIL', () => {
      // The exception is `order` the sequence position, never the Order entity.
      expect(isBanned('orderId', 'string')).toBe(true);
      expect(isBanned('orderNumber', 'string')).toBe(true);
      expect(isBanned('orderStatus', 'string')).toBe(true);
      expect(isBanned('orders', 'array')).toBe(true);
    });
  });
});
