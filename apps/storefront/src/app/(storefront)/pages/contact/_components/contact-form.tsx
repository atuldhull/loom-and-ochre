'use client';

import { ENQUIRY_MESSAGE_MAX_LENGTH, ENQUIRY_TOPICS, topicAsksForOrderNumber } from '@repo/core';
import { Button, describedBy, errorId, Field, hintId } from '@repo/ui';
import { useActionState, useEffect, useId, useRef, useState } from 'react';

import { submitEnquiry } from '../../../../../actions/enquiry';
import { IDLE_ENQUIRY_STATE, type EnquiryFormState } from '../../../../../lib/enquiry/form-state';
import {
  INVALID_MESSAGE,
  RATE_LIMITED_MESSAGE,
  TOKEN_EXPIRED_MESSAGE,
  TOKEN_INVALID_MESSAGE,
  UNAVAILABLE_MESSAGE,
} from '../../../../../lib/enquiry/copy';

/**
 * The contact form (phase 14f §2B.3 / §2C; PRD §5.1.24 section 3, FLOW-12, `AC-CONT-03`/`-05`).
 *
 * THE ACCESSIBILITY CONTRACT THIS COMPONENT EXISTS TO KEEP (constraint 4, WCAG 2.2 AA):
 *   - **No challenge of any kind.** No CAPTCHA, no puzzle, no "click the images", nothing
 *     visual and nothing cognitive. WCAG 2.2 3.3.8 is satisfied by there being NO TEST AT ALL.
 *     The defence is the rotating hashed honeypot, the signed timing token and the rate limiter
 *     — all of them invisible, none of them asking the human for anything.
 *   - **Paste works everywhere** (`AC-CONT-05`). Nothing here binds `onPaste`, and nothing ever
 *     should: a form that blocks paste is a form a password manager and a screen-reader user
 *     cannot fill.
 *   - The topic is a **radio group with a visible `<legend>`**, not a `<select>` — §2B.3 is
 *     explicit, and seven options is exactly the size where radios beat a collapsed listbox.
 *   - Every label is programmatically associated (`<label for>` via `Field`); the error region
 *     is `aria-live="polite"`; the confirmation is announced and takes focus (§2C).
 *
 * THE MESSAGE IS NEVER LOST (`AC-CONT-03`). The textarea is UNCONTROLLED and never re-keyed, so
 * a failed submission — any failure, including `TOKEN_EXPIRED` — leaves what they typed exactly
 * where it was. The only thing that clears it is a genuine success, which replaces the whole
 * form in place.
 *
 * NO ATTACHMENTS. §5.1.24 wants a photo upload for the damage path; it needs the Cloudinary
 * signed-upload path, which is not this phase's. §3 is explicit that a DISABLED "Add a photo"
 * button must NOT be rendered — a control that cannot work is worse than an absent one — so
 * there is nothing here at all. Deferral flagged in the 14f report.
 */

export type ContactFormProps = {
  /** The honeypot field's name for TODAY, from `issueFormToken` on the server. It rotates. */
  readonly honeypotFieldName: string;
  /** The signed render token. Carries the timestamp the timing check reads. */
  readonly formToken: string;
  /** `?ref` — a PRODUCT SLUG (phase 14f; the order-status `?ref={signedToken}` is phase 28). */
  readonly productRef: string | null;
  /** The studio's address, for the fallback route on a failure. Null ⇒ that line is omitted. */
  readonly studioEmail: string | null;
  /** The WhatsApp handoff URL, quoted in the confirmation. Null ⇒ that sentence is omitted. */
  readonly whatsappUrl: string | null;
};

/** The failure copy for a given state. `null` when there is nothing to announce. */
function failureMessage(state: EnquiryFormState): string | null {
  switch (state.status) {
    case 'RATE_LIMITED':
      return RATE_LIMITED_MESSAGE;
    case 'TOKEN_EXPIRED':
      return TOKEN_EXPIRED_MESSAGE;
    case 'TOKEN_INVALID':
      return TOKEN_INVALID_MESSAGE;
    case 'UNAVAILABLE':
      return UNAVAILABLE_MESSAGE;
    case 'INVALID':
      return INVALID_MESSAGE;
    default:
      return null;
  }
}

export function ContactForm({
  honeypotFieldName,
  formToken,
  productRef,
  studioEmail,
  whatsappUrl,
}: ContactFormProps) {
  const [state, formAction, pending] = useActionState<EnquiryFormState, FormData>(
    submitEnquiry,
    IDLE_ENQUIRY_STATE,
  );

  const baseId = useId();
  const topicId = `${baseId}-topic`;
  const orderNumberId = `${baseId}-order-number`;
  const nameId = `${baseId}-name`;
  const emailId = `${baseId}-email`;
  const phoneId = `${baseId}-phone`;
  const messageId = `${baseId}-message`;
  const countId = `${baseId}-count`;

  const [topic, setTopic] = useState<string>('');
  const [messageLength, setMessageLength] = useState(0);
  const confirmationRef = useRef<HTMLDivElement | null>(null);

  const sent = state.status === 'SENT';
  const failure = failureMessage(state);
  const fieldErrors = state.status === 'INVALID' ? state.fieldErrors : {};

  // §2C: the confirmation is ANNOUNCED (`aria-live="polite"` on the region below) AND takes
  // focus, so a screen-reader user is not left at the top of a form that no longer exists and a
  // keyboard user's next Tab continues from the confirmation rather than from nowhere.
  useEffect(() => {
    if (sent) confirmationRef.current?.focus();
  }, [sent]);

  if (sent) {
    return (
      <div
        ref={confirmationRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className="ui-contact-confirmation"
      >
        {/* FLOW-12.5: the confirmation replaces the form IN PLACE. Never a redirect to a bare
            "thank you" page that loses the context the visitor came here with. */}
        <h2 className="font-display text-heading-l text-ink-primary">Sent.</h2>
        <p className="mt-3 text-body-l text-ink-secondary">
          Aarti will reply to {state.email}, usually within a working day.
          {whatsappUrl !== null ? " If it's urgent, WhatsApp is faster." : null}
        </p>
        {/* §5.1.24: the message is echoed back, so they have their own copy of what they sent.
            Rendered as PLAIN TEXT in a <p> — never linkified, never HTML (§19.6.2). */}
        <p className="mt-6 text-body-s text-ink-muted">What you sent me:</p>
        <p className="ui-contact-echo mt-2 text-body-m text-ink-primary">{state.messageText}</p>
      </div>
    );
  }

  return (
    <form action={formAction} className="ui-contact-form" noValidate>
      {/* The signed render token. Carries the timestamp the <1.5s timing check reads; a visitor
          never sees it and never has to understand it. */}
      <input type="hidden" name="formToken" value={formToken} readOnly />
      {/* `?ref` travels with the submission so the piece survives a failed first attempt. The
          server resolves it BY SLUG and ignores any `productId` the payload carries. */}
      {productRef !== null ? <input type="hidden" name="ref" value={productRef} readOnly /> : null}

      {/* THE HONEYPOT. Its name is HMAC(pepper, formId + dayBucket) and ROTATES every UTC day,
          so a bot cannot hard-code it. Off-screen via `.ui-honeypot` — NEVER `display:none`
          alone, which some bots detect and skip. `aria-hidden` + `tabindex="-1"` keep it out of
          the accessibility tree and out of the tab order entirely, so no assistive-technology
          user can ever be trapped by a field that is not for them. A filled honeypot is a
          SILENT DROP: HTTP 200, the normal success UI, and nothing written. */}
      <div className="ui-honeypot" aria-hidden="true">
        <label htmlFor={`${baseId}-hp`}>Leave this field empty</label>
        <input
          id={`${baseId}-hp`}
          type="text"
          name={honeypotFieldName}
          tabIndex={-1}
          autoComplete="off"
          defaultValue=""
        />
      </div>

      {/* §2C / constraint 4: the ONE error region, announced politely. It is never the only
          channel — a field that failed also carries its own message, and the failure copy says
          what to do. `aria-live` sits on a container that is always in the DOM, because a
          region inserted at the moment it fills is not reliably announced. */}
      <div role="status" aria-live="polite" className="ui-contact-status">
        {failure !== null ? (
          <div className="ui-contact-error">
            <p className="text-body-m">{failure}</p>
            <p className="mt-2 text-body-s text-ink-secondary">
              Your message is still in the box below — press <strong>Send it</strong> to try again
              {studioEmail !== null ? (
                <>
                  , or write to me directly at{' '}
                  <a className="ui-link ui-link--inline" href={`mailto:${studioEmail}`}>
                    {studioEmail}
                  </a>
                </>
              ) : null}
              .
            </p>
          </div>
        ) : null}
      </div>

      {/* THE TOPIC — the SEVEN from §5.1.24 (not FLOW-12's five; the page spec wins, flagged in
          the 14f report), as a radio group with a VISIBLE <legend>. */}
      <fieldset className="ui-contact-fieldset">
        <legend className="ui-contact-legend">What is this about?</legend>
        <div className="ui-contact-topics">
          {ENQUIRY_TOPICS.map((option, index) => {
            const id = `${topicId}-${String(index)}`;
            return (
              <div className="ui-contact-topic" key={option}>
                <input
                  className="ui-radio"
                  type="radio"
                  id={id}
                  name="topic"
                  value={option}
                  checked={topic === option}
                  onChange={() => {
                    setTopic(option);
                  }}
                />
                <label htmlFor={id}>{option}</label>
              </div>
            );
          })}
        </div>
      </fieldset>

      {/* §2B.3: `orderNumber` is revealed ONLY for `An order` / `A return or damage`. It is
          removed from the DOM rather than hidden, so it is never a focus stop a keyboard user
          lands on and cannot see. It is OPTIONAL, always — and it is never validated at submit
          time (FLOW-12 A1: "that email doesn't match that order" is an enumeration oracle). */}
      {topicAsksForOrderNumber(topic) ? (
        <Field
          id={orderNumberId}
          label="Order number"
          hint="It looks like LO-10001, and it is on your confirmation email. Leave it blank if you cannot find it — I will still find you."
        >
          <input
            className="ui-input"
            id={orderNumberId}
            name="orderNumber"
            type="text"
            autoComplete="off"
            inputMode="text"
            aria-describedby={describedBy(orderNumberId, { hint: true })}
          />
        </Field>
      ) : null}

      <Field id={nameId} label="Your name">
        <input
          className="ui-input"
          id={nameId}
          name="name"
          type="text"
          autoComplete="name"
          aria-describedby={describedBy(nameId, {})}
        />
      </Field>

      {/* THE ONLY REQUIRED IDENTITY (§5.1.24). `Field` marks it with the WORD "(required)",
          never an asterisk. `aria-invalid` and the error id go on the control, per FR-DS-053. */}
      <Field
        id={emailId}
        label="Your email"
        required
        hint="So I can write back. It is the only thing I actually need."
        {...(fieldErrors['email'] === undefined ? {} : { error: fieldErrors['email'] })}
      >
        <input
          className="ui-input"
          id={emailId}
          name="email"
          type="email"
          autoComplete="email"
          required
          aria-invalid={fieldErrors['email'] === undefined ? undefined : true}
          aria-describedby={describedBy(emailId, {
            hint: true,
            error: fieldErrors['email'] !== undefined,
          })}
        />
      </Field>

      <Field
        id={phoneId}
        label="Your phone number"
        hint="Optional — only if you would like a call back."
        {...(fieldErrors['phone'] === undefined ? {} : { error: fieldErrors['phone'] })}
      >
        <input
          className="ui-input"
          id={phoneId}
          name="phone"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          aria-invalid={fieldErrors['phone'] === undefined ? undefined : true}
          aria-describedby={describedBy(phoneId, {
            hint: true,
            error: fieldErrors['phone'] !== undefined,
          })}
        />
      </Field>

      <Field
        id={messageId}
        label="Your message"
        hint="Tell me what you were trying to do, and I will pick it up from there."
        {...(fieldErrors['message'] === undefined ? {} : { error: fieldErrors['message'] })}
      >
        <textarea
          className="ui-input ui-textarea"
          id={messageId}
          name="message"
          rows={8}
          // §5.1.24's 2,000-character cap. The server enforces the same number in Zod — this
          // attribute is the courtesy, not the guard (the payload is forged, canon §6.3).
          maxLength={ENQUIRY_MESSAGE_MAX_LENGTH}
          onChange={(event) => {
            setMessageLength(event.target.value.length);
          }}
          aria-invalid={fieldErrors['message'] === undefined ? undefined : true}
          aria-describedby={[
            hintId(messageId),
            countId,
            fieldErrors['message'] !== undefined ? errorId(messageId) : null,
          ]
            .filter((id): id is string => id !== null)
            .join(' ')}
        />
      </Field>

      {/* THE LIVE COUNT — and deliberately NOT `aria-live`. A count that re-announces on every
          keystroke would make the field unusable with a screen reader; it is instead part of the
          textarea's `aria-describedby`, so it is read on focus and on demand. §2B.3 requires it
          not to be the only error channel, and it is not: the server's own message for an
          over-long body renders in the field's error slot AND in the announced status region. */}
      <p className="ui-contact-count text-body-s text-ink-muted" id={countId}>
        {ENQUIRY_MESSAGE_MAX_LENGTH - messageLength} characters left of {ENQUIRY_MESSAGE_MAX_LENGTH}
      </p>

      <div className="ui-contact-actions">
        <Button type="submit" variant="primary" size="lg" loading={pending} loadingLabel="Sending…">
          Send it
        </Button>
      </div>
    </form>
  );
}
