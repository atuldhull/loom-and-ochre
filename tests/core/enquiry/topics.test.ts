import {
  ENQUIRY_MESSAGE_MAX_LENGTH,
  ENQUIRY_TOPICS,
  isEnquiryTopic,
  ORDER_TOPICS,
  topicAsksForOrderNumber,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14f §5 AC 10 — the seven topics, and the two that reveal `orderNumber`.
 *
 * THE CONFLICT THIS FILE PINS DOWN. §5.1.24 (the page spec, and the ground truth for what is on
 * the page) lists SEVEN topics; FLOW-12's ASCII sketch of the form shows FIVE, and they are not
 * even a subset of each other. The page spec wins, and this test is where that ruling stops
 * being a paragraph in a report and becomes a red build if anyone quietly changes it.
 */

describe('the seven contact topics (§5.1.24 section 3)', () => {
  it('is exactly the seven from the page spec, in the order the page renders them', () => {
    expect([...ENQUIRY_TOPICS]).toEqual([
      'An order',
      'A return or damage',
      'A commission',
      'Trade or bulk',
      'Press',
      'Accessibility',
      'Something else',
    ]);
  });

  it('is SEVEN, not FLOW-12’s five, and carries neither of the sketch-only options', () => {
    expect(ENQUIRY_TOPICS).toHaveLength(7);
    // FLOW-12's sketch has these; §5.1.24 does not, so neither do we.
    expect([...ENQUIRY_TOPICS]).not.toContain('A piece I am looking at');
    expect([...ENQUIRY_TOPICS]).not.toContain('Bulk / trade');
    // …and it DOES have the two the sketch omits.
    expect([...ENQUIRY_TOPICS]).toContain('Press');
    expect([...ENQUIRY_TOPICS]).toContain('Accessibility');
  });

  it('has no duplicates — a radio group with two identical labels is unusable', () => {
    expect(new Set(ENQUIRY_TOPICS).size).toBe(ENQUIRY_TOPICS.length);
  });

  it('reveals orderNumber for exactly the two order topics, and for nothing else', () => {
    expect([...ORDER_TOPICS]).toEqual(['An order', 'A return or damage']);
    for (const topic of ENQUIRY_TOPICS) {
      const expected = topic === 'An order' || topic === 'A return or damage';
      expect(topicAsksForOrderNumber(topic), topic).toBe(expected);
    }
    // An empty or unknown selection reveals nothing.
    expect(topicAsksForOrderNumber('')).toBe(false);
    expect(topicAsksForOrderNumber('Refund me now')).toBe(false);
  });

  it('every ORDER_TOPICS entry is a real published topic — the two lists cannot drift', () => {
    for (const topic of ORDER_TOPICS) {
      expect([...ENQUIRY_TOPICS]).toContain(topic);
    }
  });

  it('accepts only a published topic — the payload is forged (canon §6.3)', () => {
    for (const topic of ENQUIRY_TOPICS) expect(isEnquiryTopic(topic)).toBe(true);
    for (const hostile of [
      'an order',
      'ORDER',
      '',
      ' An order ',
      null,
      undefined,
      42,
      {},
      ['An order'],
    ]) {
      expect(isEnquiryTopic(hostile), JSON.stringify(hostile)).toBe(false);
    }
  });

  it('caps the message at 2,000 characters — §5.1.24, and the number is not a literal anywhere else', () => {
    expect(ENQUIRY_MESSAGE_MAX_LENGTH).toBe(2000);
  });
});
