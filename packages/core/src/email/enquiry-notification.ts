import type { EmailMessage } from './port';

/**
 * The SECOND message (RELEASE-PLAN.md §"The six M1 deviations", **D2** — "THIS WAS THE HOLE").
 *
 * WHY THIS EXISTS, AND WHY THE PHASE FILE DOES NOT MENTION IT. Phase 14e §2E as written builds
 * ONE message, the acknowledgement to the CUSTOMER, and 14f stops there: "the owner's Enquiry
 * inbox, the reply UI, unread counts — phase 38." **Phase 38 is M4.** So as cut, M1 shipped a
 * contact form whose messages land in a Postgres table NOBODY OPENS — the customer is told
 * "It's with me", and it is with nobody. D2 closes that hole inside 14e/14f and is explicit
 * that without it **M1 is not publishable**. A RELEASE-PLAN deviation outranks the phase prompt
 * where they disagree, so the "one message" instruction in §2E is read as "one message to the
 * customer", and this is the notification to the studio.
 *
 * WHAT IT IS NOT. It is not an `AlertType` and must never become one: `33d` closes that enum at
 * eight values permanently, and an enquiry is a customer talking to a shop, not a security
 * event. It is not phase 38's inbox either — this is one email to an address the owner already
 * reads, which is the whole point: it needs no new UI, no login and no deploy.
 *
 * HOW IT IS SENT (14f wires it, and the port already guarantees this):
 *   - to `Setting.studioEmail` — a `Setting` row, not an env var, so Aarti can change the
 *     address she reads from her phone with no deploy (NN-07). A MISSING row means there is
 *     nowhere to send it: 14f omits the send and reports it, exactly as FLOW-12 omits any
 *     handoff whose `Setting` is absent. It never invents an address.
 *   - **best-effort, OUTSIDE the transaction**, through `sendBestEffort` — a transport outage goes
 *     to Sentry, never 500s the visitor, and never rolls back the committed `EnquiryMessage`
 *     row. Losing the notification is a nuisance; losing the message is canon §13.9's cardinal
 *     sin, and the row is already committed before this is rendered.
 *   - with **`Reply-To` set to the sender**, so answering is one tap.
 *
 * PLAIN TEXT, and this message is the reason the rule matters most. Every field below except
 * `to` and `brandName` is TYPED BY AN ANONYMOUS STRANGER on a public form. §19.6.2 stores and
 * renders enquiry bodies as plain text with nothing auto-linked, so the studio's own mail
 * client is handed no element the sender authored. Header-bearing values are additionally
 * stripped of CR/LF below — see `singleLine`.
 */

export type EnquiryNotificationInput = {
  /** `Setting.studioEmail`. Passed in, never a literal — the studio may change it (NN-07). */
  readonly to: string;
  /** D3 — the brand is a placeholder and is env-driven; never hard-coded. */
  readonly brandName: string;
  /** The sender's address. Becomes `Reply-To`, and is the only identity the form requires. */
  readonly senderEmail: string;
  /** Optional on the form: someone who would rather not give a name still gets a reply. */
  readonly senderName: string | null;
  /** The chosen topic's label, or `null` when they chose nothing. */
  readonly topicLabel: string | null;
  /** Verbatim, as they typed it. Never truncated — she needs the whole thing to answer it. */
  readonly messageText: string;
  /** The `?ref` piece slug (D1/FLOW-12.4), attached server-side. `null` off a PDP. */
  readonly productSlug: string | null;
  /** An absolute URL to that piece, so she can open it from the mail. `null` when unknown. */
  readonly productUrl: string | null;
};

/**
 * Collapse anything that will sit in a HEADER (subject, Reply-To) onto one line.
 *
 * A CR or LF in a header value is the classic header-injection vector — a sender whose "name"
 * contains a newline followed by `Bcc:` is trying to make our studio's mail server relay for
 * them. Our transport posts JSON (so a newline is escaped, not raw), but the defence belongs
 * HERE, at the boundary where hostile text becomes a header, and not in one adapter's encoding
 * habits: canon §6.3 says treat the whole payload as forged, and phase 27 may swap the
 * transport for one that writes headers itself.
 *
 * The BODY is deliberately NOT passed through this — a message's own line breaks are the
 * visitor's words and are preserved exactly (§19.6.2).
 */
function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function renderEnquiryNotification(input: EnquiryNotificationInput): EmailMessage {
  // Who it is from, for the subject line: the name if they gave one, otherwise the address.
  // She scans this in a phone notification, so the useful half goes first.
  const senderLabel = singleLine(input.senderName ?? '') || singleLine(input.senderEmail);
  const topic = input.topicLabel === null ? null : singleLine(input.topicLabel);

  const lines: string[] = [
    'Someone has written to the studio.',
    '',
    `From: ${senderLabel}`,
    `Email: ${singleLine(input.senderEmail)}`,
  ];

  if (topic !== null) lines.push(`About: ${topic}`);

  // The piece, when the enquiry came off a PDP (FLOW-12.4). Slug AND link: the slug is the
  // durable identifier for her records, the URL is what she can actually tap.
  if (input.productSlug !== null) lines.push(`Piece: ${singleLine(input.productSlug)}`);
  if (input.productUrl !== null) lines.push(`Link: ${singleLine(input.productUrl)}`);

  lines.push(
    '',
    'What they wrote:',
    '',
    // Verbatim. Not trimmed of its own line breaks, not linkified, not summarised.
    input.messageText,
    '',
    'Reply to this email and your answer goes straight to them.',
  );

  return {
    to: input.to,
    // No ticket number and no "[Enquiry #]" — there is one person reading this inbox, and a
    // reference code she cannot look up anywhere is noise. Honest and scannable instead.
    subject: `New enquiry from ${senderLabel}${topic === null ? '' : ` - ${topic}`} - ${input.brandName}`,
    text: lines.join('\n'),
    // D2: one tap to answer the customer.
    replyTo: singleLine(input.senderEmail),
  };
}
