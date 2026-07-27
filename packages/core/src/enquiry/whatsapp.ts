/**
 * core/enquiry/whatsapp — the WhatsApp enquiry deep link (FLOW-12.7 / RELEASE-PLAN D1).
 *
 * A plain `wa.me` URL, pre-filled with context: no SDK, no widget, no script, nothing that
 * loads on our origin (PERF-201, NFR-SEC-270). The number comes from the `Setting.whatsappNumber`
 * row and is NEVER a literal (NN-07); when the Setting is absent this returns `null` so the caller
 * renders nothing at all — a missing row simply omits the handoff, it never falls back to an
 * invented number.
 *
 * The prefill carries the piece the visitor came from, when there is one, so Aarti opens the chat
 * already knowing what they are looking at. This is the ONE builder the contact page and every
 * enquiry CTA share, so the message and the number can never drift between surfaces.
 */
export function whatsappEnquiryHref(input: {
  readonly whatsappNumber: string | null;
  readonly productRef?: string | null;
}): string | null {
  if (input.whatsappNumber === null) return null;
  const productRef = input.productRef ?? null;
  const text =
    productRef === null || productRef === ''
      ? 'Hello — I found you through the website.'
      : `Hello — I'm looking at ${productRef} on the website.`;
  return `https://wa.me/${input.whatsappNumber}?text=${encodeURIComponent(text)}`;
}
