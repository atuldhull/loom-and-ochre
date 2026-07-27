import { HOME_MODULE_TYPES, orderHomeModules, plainTextFromPortableText } from '@repo/core';
import { describe, expect, it, vi } from 'vitest';

/**
 * Phase 13b §2.1 / AC 2 / AC 3 — the home-module contract, PURE (no DB, no network).
 *
 * `orderHomeModules` drops a hidden module, drops an unknown `moduleType`, keeps ONE instance
 * per type (lowest `order` wins; equal `order` → lower documentId), sorts by `order` ASC,
 * enforces DM-10 (a price-shaped key drops the whole document and is reported), and NEVER
 * throws — a malformed input array yields `[]`.
 */

describe('HOME_MODULE_TYPES', () => {
  it('Given the locked allowlist, Then it is the eleven §5.1.1 types in order', () => {
    // Load-bearing: phase 47 imports this exact constant and expects `ONE_OF_A_KIND_SPOTLIGHT`.
    expect([...HOME_MODULE_TYPES]).toEqual([
      'HERO',
      'FEATURED_COLLECTION',
      'NEW_ARRIVALS',
      'ONE_OF_A_KIND_SPOTLIGHT',
      'MAKER',
      'PROCESS',
      'CATEGORY_TILES',
      'TESTIMONIALS',
      'JOURNAL_TEASER',
      'INSTAGRAM',
      'NEWSLETTER',
    ]);
  });
});

describe('orderHomeModules', () => {
  it('Given a hidden module, When ordered, Then it is dropped from the DOM set', () => {
    const result = orderHomeModules([
      { _id: 'a', moduleType: 'HERO', order: 0, heroAltText: 'A tree of life in indigo.' },
      { _id: 'b', moduleType: 'NEW_ARRIVALS', order: 1, isHidden: true },
    ]);
    expect(result.map((m) => m.type)).toEqual(['HERO']);
  });

  it('Given an unknown moduleType, When ordered, Then it is dropped', () => {
    const result = orderHomeModules([
      { _id: 'a', moduleType: 'HERO', order: 0 },
      { _id: 'b', moduleType: 'MYSTERY_BAND', order: 1 },
    ]);
    expect(result.map((m) => m.type)).toEqual(['HERO']);
  });

  it('Given the write-side spellings, When ordered, Then they map to the read-side vocabulary', () => {
    const result = orderHomeModules([
      { _id: 'a', moduleType: 'ONE_OF_ONE', order: 1 },
      { _id: 'b', moduleType: 'JOURNAL', order: 0 },
    ]);
    expect(result.map((m) => m.type)).toEqual(['JOURNAL_TEASER', 'ONE_OF_A_KIND_SPOTLIGHT']);
  });

  it('Given two HERO docs, When ordered, Then the lower order wins (one instance)', () => {
    const result = orderHomeModules([
      { _id: 'high', moduleType: 'HERO', order: 5, heading: 'Late' },
      { _id: 'low', moduleType: 'HERO', order: 2, heading: 'Early' },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.headline).toBe('Early');
  });

  it('Given two HERO docs at equal order, When ordered, Then the lower documentId wins', () => {
    const result = orderHomeModules([
      { _id: 'zzz', moduleType: 'HERO', order: 2, heading: 'Z' },
      { _id: 'aaa', moduleType: 'HERO', order: 2, heading: 'A' },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.headline).toBe('A');
  });

  it('Given modules out of order, When ordered, Then the result sorts by order ASC', () => {
    const result = orderHomeModules([
      { _id: 'c', moduleType: 'NEW_ARRIVALS', order: 2 },
      { _id: 'a', moduleType: 'HERO', order: 0 },
      { _id: 'b', moduleType: 'FEATURED_COLLECTION', order: 1 },
    ]);
    expect(result.map((m) => m.type)).toEqual(['HERO', 'FEATURED_COLLECTION', 'NEW_ARRIVALS']);
  });

  it('Given a doc carrying a priceMinor key, When ordered, Then it is dropped and reported (DM-10)', () => {
    const report = vi.fn();
    const result = orderHomeModules(
      [
        { _id: 'a', moduleType: 'HERO', order: 0 },
        { _id: 'evil', moduleType: 'NEW_ARRIVALS', order: 1, priceMinor: 999900 },
      ],
      report,
    );
    // The price-bearing doc never reaches the renderer.
    expect(result.map((m) => m.type)).toEqual(['HERO']);
    expect(report).toHaveBeenCalledWith(
      'DM10_COMMERCIAL_KEY',
      expect.stringContaining('priceMinor'),
    );
  });

  it('Given a nested price-shaped key, When ordered, Then it still trips DM-10', () => {
    const report = vi.fn();
    const result = orderHomeModules(
      [
        {
          _id: 'a',
          moduleType: 'HERO',
          order: 0,
          meta: { deep: { availabilityType: 'ONE_OF_A_KIND' } },
        },
      ],
      report,
    );
    expect(result).toEqual([]);
    expect(report).toHaveBeenCalledWith(
      'DM10_COMMERCIAL_KEY',
      expect.stringContaining('availabilityType'),
    );
  });

  it('Given [null, 42, {}, {moduleType:"HERO"}], When ordered, Then it returns [] and never throws', () => {
    // `{moduleType:'HERO'}` has no `order` — a module without a sequence position is dropped.
    expect(() => orderHomeModules([null, 42, {}, { moduleType: 'HERO' }])).not.toThrow();
    expect(orderHomeModules([null, 42, {}, { moduleType: 'HERO' }])).toEqual([]);
  });

  it('Given a module with a Portable Text body, When ordered, Then body is the plain text', () => {
    const result = orderHomeModules([
      {
        _id: 'a',
        moduleType: 'HERO',
        order: 0,
        heading: 'One studio, one maker.',
        bodyPortableText: [
          {
            _type: 'block',
            children: [
              { _type: 'span', text: 'Folk art from ' },
              { _type: 'span', text: 'one Indian studio.' },
            ],
          },
        ],
      },
    ]);
    expect(result[0]?.body).toBe('Folk art from one Indian studio.');
  });

  it('Given relatedProductIds, When ordered, Then productId is the first element', () => {
    const result = orderHomeModules([
      { _id: 'a', moduleType: 'ONE_OF_ONE', order: 0, relatedProductIds: ['prod-1', 'prod-2'] },
    ]);
    expect(result[0]?.productId).toBe('prod-1');
  });
});

describe('plainTextFromPortableText', () => {
  it('Given undefined blocks, Then it returns an empty string', () => {
    expect(plainTextFromPortableText(undefined)).toBe('');
    expect(plainTextFromPortableText(null)).toBe('');
  });

  it('Given a non-block type, Then it contributes nothing', () => {
    expect(plainTextFromPortableText([{ _type: 'imageBlock', mediaId: 'x', altText: 'y' }])).toBe(
      '',
    );
  });
});
