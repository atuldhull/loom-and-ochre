/**
 * core/email — the transactional-email PORT (phase 14e §2E).
 *
 * The MINIMUM, at the right seam. Phase 27 owns email infrastructure: Broadcasts, bounce
 * handling, Inngest retries, a React Email component set, a template library. None of that is
 * here, and none of it should be added here. This module defines the interface; `adapters/resend/`
 * implements it, and the vendor's name appears there and nowhere else (`_context.md` §3).
 *
 * PLAIN TEXT ONLY, deliberately. §19.6.2: "review bodies … and enquiry messages are stored and
 * rendered as PLAIN TEXT. No markdown, no HTML, no rich text, no links auto-linked into
 * anchors." The acknowledgement echoes back what the visitor wrote, so the safest possible
 * rendering of that echo is the one where the customer cannot author an element at all.
 */

export type EmailMessage = {
  readonly to: string;
  readonly subject: string;
  /** Plain text. Never HTML, never markdown, never an auto-linked URL (§19.6.2). */
  readonly text: string;
  /**
   * The address a reply goes to when it is NOT the `from` address (RELEASE-PLAN D2).
   *
   * Exists for exactly one message today: `EnquiryNotification` goes to the studio's own
   * inbox, so `from` is the studio's sending domain and a naive "Reply" would mail the studio
   * itself. `replyTo` is the CUSTOMER, so Aarti answers an enquiry with one tap from her phone
   * — which is the whole test in `_context.md` §10.
   *
   * Omitted on every other message. `renderEnquiryAcknowledgement` does not set it: a reply to
   * the acknowledgement should reach the studio, which is already where `from` points.
   */
  readonly replyTo?: string;
};

export type EmailSendResult =
  | { readonly ok: true; readonly providerMessageId: string | null }
  | { readonly ok: false; readonly reason: string };

export interface EmailPort {
  /** For the log line: which transport reported the outcome. Never a secret, never a key. */
  readonly name: string;
  /**
   * MAY reject — a transport can fail in ways it cannot describe. Callers on a write path must
   * therefore go through `sendBestEffort`, which is the contract 14f relies on.
   */
  send(message: EmailMessage): Promise<EmailSendResult>;
}

/**
 * The acknowledgement is a COURTESY, not part of the transaction (§2E).
 *
 * This helper is what makes "best-effort, outside the transaction" real rather than a comment:
 * it NEVER rejects and NEVER throws, whatever the adapter does, so it cannot poison a caller's
 * transaction and it cannot turn a delivered message into a failed submission. A failure is
 * reported (Sentry seam) and the visitor still sees "It's with me." — because it is: the
 * `EnquiryMessage` row is committed before this is ever called. Losing the ack is a nuisance;
 * losing the message would be canon §13.9's cardinal sin.
 */
export async function sendBestEffort(
  port: EmailPort,
  message: EmailMessage,
  reportFailure: (reason: string) => void,
): Promise<void> {
  try {
    const result = await port.send(message);
    if (!result.ok) reportFailure(`${port.name}: ${result.reason}`);
  } catch (error) {
    reportFailure(`${port.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
