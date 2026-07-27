import { formatReadingTime, readingTimeMinutes, type PortableText } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14a §6 / AC 4 — reading time is derived from the Portable Text on the server, PURE (no DB,
 * no clock, no Sanity `readingTime` field, which does not exist). 200 wpm, rounded up, floored at 1.
 */

/** A standard Portable Text block carrying one span of `text`. */
function block(text: string): PortableText[number] {
  return { _type: 'block', style: 'normal', children: [{ _type: 'span', text }] };
}

/** A body of exactly `count` space-separated words in one block. */
function bodyOfWords(count: number): PortableText {
  return [block(Array.from({ length: count }, (_, index) => `word${String(index + 1)}`).join(' '))];
}

describe('reading-time — 200 wpm, ceil, floor of 1', () => {
  it('given 401 words, when computed, then it is 3 min read (ceil of 401/200)', () => {
    expect(readingTimeMinutes(bodyOfWords(401))).toBe(3);
    expect(formatReadingTime(bodyOfWords(401))).toBe('3 min read');
  });

  it('given exactly 200 words, then it is 1 min read; 201 words tips to 2', () => {
    expect(readingTimeMinutes(bodyOfWords(200))).toBe(1);
    expect(readingTimeMinutes(bodyOfWords(201))).toBe(2);
  });

  it('given an empty body, then it is 1 min read — never 0', () => {
    expect(readingTimeMinutes([])).toBe(1);
    expect(formatReadingTime([])).toBe('1 min read');
    expect(readingTimeMinutes(null)).toBe(1);
    expect(readingTimeMinutes(undefined)).toBe(1);
  });

  it('given blocks with unrecognised types, then they contribute no words and do not throw', () => {
    const mixed: PortableText = [
      { _type: 'imageBlock', mediaId: 'm1', altText: 'a photo' },
      { _type: 'productBlock', productId: 'p1' },
      { _type: 'pullQuote', children: [{ _type: 'span', text: 'ignored because not a block' }] },
      block('one two three'),
    ];
    // Only the trailing standard block's three words count → 1 min, and nothing throws.
    expect(() => readingTimeMinutes(mixed)).not.toThrow();
    expect(readingTimeMinutes(mixed)).toBe(1);
  });

  it('given a block whose children is missing or malformed, then it is total and safe', () => {
    const malformed = [
      { _type: 'block' },
      { _type: 'block', children: 'not-an-array' },
      { _type: 'block', children: [{ _type: 'span' }, { _type: 'span', text: 42 }] },
    ] as unknown as PortableText;
    expect(readingTimeMinutes(malformed)).toBe(1);
  });
});
