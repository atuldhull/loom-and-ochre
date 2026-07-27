import type { EmailMessage } from './port';

/**
 * The ONE message this phase builds (phase 14e §2E): the enquiry acknowledgement.
 *
 * FLOW-12's happy path and §5.1.24 both specify its contents exactly — "the SLA, a copy of what
 * they wrote, and the studio's working hours" — so that is what it carries, and nothing else.
 * No marketing, no unsubscribe pitch, no "while you're here": contacting the studio is NOT
 * consent to marketing (NN-01, and FLOW-12's "Persisted" note says so in as many words).
 *
 * Every variable piece of it is PASSED IN, never literal:
 *   - `brandName` is D3/NN-07 — the shop name, a `Setting` the owner edits; the caller reads it
 *     and passes it in, because core/ is framework-free and reads no config;
 *   - `artisanName`, `slaLine` and `studioHoursLine` come from `Setting` rows, so Aarti can
 *     correct her own hours from her phone with no deploy (NN-07) — and FLOW-12.6 REQUIRES the
 *     published SLA to change when reality changes, which a literal in a .ts file cannot do.
 *
 * Plain text only (§19.6.2). The echoed message is the visitor's own words, unmodified and
 * unlinked; the customer cannot author an element because there is no element to author.
 */

export type EnquiryAcknowledgementInput = {
  readonly to: string;
  /** D3 / NN-07 — the shop name from `Setting.brandName`, PASSED IN. core/ reads no config. */
  readonly brandName: string;
  /** `Setting.artisanName`. The mail is signed by a person, not by a system. */
  readonly artisanName: string;
  /** `Setting.enquirySlaLine` — the promise, exactly as the contact page publishes it. */
  readonly slaLine: string;
  /** `Setting.studioHoursLine` — the honest caveat, in IST. */
  readonly studioHoursLine: string;
  /** The chosen topic's label, or `null` when they chose nothing. */
  readonly topicLabel: string | null;
  /** Verbatim, as they typed it. Echoed so they have their own copy (FLOW-12). */
  readonly messageText: string;
};

export function renderEnquiryAcknowledgement(input: EnquiryAcknowledgementInput): EmailMessage {
  const lines: string[] = [
    "It's with me.",
    '',
    input.slaLine,
    input.studioHoursLine,
    '',
    'Here is what you sent, so you have a copy:',
    '',
  ];

  if (input.topicLabel !== null) lines.push(`About: ${input.topicLabel}`, '');
  lines.push(input.messageText, '', `${input.artisanName}`, input.brandName);

  return {
    to: input.to,
    // No "Re:", no ticket number, no reference code. A person read it, and a person will reply.
    subject: `I have your message - ${input.brandName}`,
    text: lines.join('\n'),
  };
}
