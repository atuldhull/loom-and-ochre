/**
 * core/enquiry/topics — the seven contact topics, and the two that ask for an order number
 * (phase 14f §2B.3; PRD §5.1.24 section 3).
 *
 * THE CONFLICT, RESOLVED HERE ONCE (flagged in the 14f report). §5.1.24 — the page spec, and
 * the ground truth for what is ON the page — lists SEVEN topics. FLOW-12's ASCII sketch of the
 * form shows FIVE, and they are not a subset (the sketch has "A piece I'm looking at", which
 * §5.1.24 does not, and lacks Press and Accessibility, which it does). **The page spec wins**:
 * a flow diagram is a narrative of the journey, §5.1.24 is the specification of the surface.
 *
 * `topic` is TYPED TEXT, never a new enum (phase 14e §2B, constraint 7): canon's enum list is
 * closed and neither 14e nor 14f may touch it. The stored value is the label the visitor saw,
 * so phase 38's inbox can render exactly what they chose without a lookup table that could
 * drift from this one.
 *
 * Framework-free: no React, no Next, no ORM type. The page, the client form and the server
 * action all read the list from HERE, so the radio group, the Zod schema and the audit record
 * can never disagree about what a legal topic is.
 */

/** The order-number field is revealed for these two, and only these two (§2B.3). */
export const ORDER_TOPICS = ['An order', 'A return or damage'] as const;

/** §5.1.24 section 3, in the order the page renders them. The stored `topic` is one of these. */
export const ENQUIRY_TOPICS = [
  'An order',
  'A return or damage',
  'A commission',
  'Trade or bulk',
  'Press',
  'Accessibility',
  'Something else',
] as const;

export type EnquiryTopic = (typeof ENQUIRY_TOPICS)[number];

/** §5.1.24: `message` is capped at 2,000 characters. The cap is enforced in Zod, server-side. */
export const ENQUIRY_MESSAGE_MAX_LENGTH = 2000;

/** A submitted value is a legal topic, or it is not stored at all. The payload is forged. */
export function isEnquiryTopic(value: unknown): value is EnquiryTopic {
  return typeof value === 'string' && (ENQUIRY_TOPICS as readonly string[]).includes(value);
}

/**
 * Does this topic reveal the `orderNumber` field? Used by the client form for the reveal AND
 * — deliberately — nowhere on the server: an `orderRefText` sent with any topic is still
 * STORED (FLOW-12 A1 refuses to validate an order reference at submit time, and refusing the
 * field for the "wrong" topic would be a validation of exactly that kind).
 */
export function topicAsksForOrderNumber(topic: string): boolean {
  return (ORDER_TOPICS as readonly string[]).includes(topic);
}
