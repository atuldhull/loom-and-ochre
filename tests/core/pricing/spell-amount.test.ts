import { money } from '@repo/core';
import { spellAmount } from '@repo/core/pricing';
import { describe, expect, it } from 'vitest';

/**
 * Phase 33a — the first-price speller (PRD §24.4.4 step 2). INR only, Indian numbering system
 * (thousand / lakh / crore); a non-INR amount returns `null` and the caller shows the figure alone.
 */

const inr = (minor: bigint) => money(minor, 'INR');

describe('spellAmount — the Indian numbering system, INR only', () => {
  it('spells thousands and hundreds', () => {
    expect(spellAmount(inr(840_000n))).toBe('eight thousand four hundred rupees'); // ₹8,400
  });

  it('spells a lakh with a compound tens group', () => {
    expect(spellAmount(inr(15_000_000n))).toBe('one lakh fifty thousand rupees'); // ₹1,50,000
  });

  it('spells a crore', () => {
    expect(spellAmount(inr(1_000_000_000n))).toBe('one crore rupees'); // ₹1,00,00,000
  });

  it('hyphenates the tens ("twenty-one"), the standard English form', () => {
    expect(spellAmount(inr(42_100n))).toBe('four hundred twenty-one rupees'); // ₹421
  });

  it('spells the teens', () => {
    expect(spellAmount(inr(1_500n))).toBe('fifteen rupees'); // ₹15
  });

  it('appends paise when the amount is not whole', () => {
    expect(spellAmount(inr(840_050n))).toBe('eight thousand four hundred rupees and fifty paise');
  });

  it('uses the singular "rupee" and "paisa"', () => {
    expect(spellAmount(inr(100n))).toBe('one rupee'); // ₹1
    expect(spellAmount(inr(101n))).toBe('one rupee and one paisa'); // ₹1.01
  });

  it('spells a sub-rupee amount as zero rupees and paise', () => {
    expect(spellAmount(inr(50n))).toBe('zero rupees and fifty paise'); // ₹0.50
  });

  it('returns null for a non-INR currency (the caller falls back to the figure)', () => {
    expect(spellAmount(money(14_900n, 'USD'))).toBeNull();
  });
});
