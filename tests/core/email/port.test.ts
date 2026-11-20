import {
  renderEnquiryAcknowledgement,
  renderEnquiryNotification,
  sendBestEffort,
  type EmailMessage,
  type EmailPort,
} from '@repo/core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14e §6 — `core/email`. The port, its two messages, and the property 14f depends on:
 * a failing adapter can never poison the caller's transaction.
 *
 * Two messages, not one: §2E specifies the acknowledgement to the CUSTOMER, and RELEASE-PLAN
 * deviation D2 adds the notification to the STUDIO — without which M1 ships a contact form
 * whose messages land in a table nobody opens.
 */

const CORE_SRC = fileURLToPath(new URL('../../../packages/core/src', import.meta.url));

const INPUT = {
  to: 'meera@example.com',
  brandName: 'PREETISINGHARTS',
  artisanName: 'Aarti',
  slaLine: 'I reply within one working day, from the studio.',
  studioHoursLine: 'I am at the table Monday to Saturday, 10:00 to 18:00 IST.',
  topicLabel: 'A piece I am looking at',
  messageText: 'Is the indigo in this one closer to navy or to ink in daylight?',
} as const;

describe('the EnquiryAcknowledgement message (§2E)', () => {
  it('given an enquiry, then the mail carries the SLA, the hours and a copy of what they wrote', () => {
    const message = renderEnquiryAcknowledgement(INPUT);
    expect(message.to).toBe('meera@example.com');
    expect(message.subject).toContain('PREETISINGHARTS');
    expect(message.text).toContain(INPUT.slaLine);
    expect(message.text).toContain(INPUT.studioHoursLine);
    expect(message.text).toContain(INPUT.messageText);
    expect(message.text).toContain('A piece I am looking at');
    expect(message.text).toContain('Aarti');
  });

  it('given no topic, then the About line is omitted rather than left blank', () => {
    const message = renderEnquiryAcknowledgement({ ...INPUT, topicLabel: null });
    expect(message.text).not.toContain('About:');
    expect(message.text).toContain(INPUT.messageText);
  });

  it('given a message containing a URL and markup, then it is echoed as PLAIN TEXT (§19.6.2)', () => {
    const hostile = 'see <script>alert(1)</script> and https://spam.example for more';
    const message = renderEnquiryAcknowledgement({ ...INPUT, messageText: hostile });
    // Verbatim, unmodified, unlinked, and in a text part with no html sibling: the customer
    // cannot author an element because there is no element to author.
    expect(message.text).toContain(hostile);
    expect(Object.keys(message)).toEqual(['to', 'subject', 'text']);
  });

  it('given the message, then it carries no marketing and no unsubscribe pitch (NN-01)', () => {
    const text = renderEnquiryAcknowledgement(INPUT).text.toLowerCase();
    for (const word of ['unsubscribe', 'newsletter', 'subscribe', 'offer', 'discount']) {
      expect(text).not.toContain(word);
    }
  });

  it('given a different brand, then nothing is hard-coded (D3)', () => {
    const message = renderEnquiryAcknowledgement({ ...INPUT, brandName: 'Another Name' });
    expect(message.subject).toContain('Another Name');
    expect(message.text).not.toContain('PREETISINGHARTS');
  });
});

const NOTIFICATION = {
  to: 'studio@example.com',
  brandName: 'PREETISINGHARTS',
  senderEmail: 'meera@example.com',
  senderName: 'Meera',
  topicLabel: 'A piece I am looking at',
  messageText: 'Is the indigo in this one closer to navy or to ink in daylight?',
  productSlug: 'marigold-border-study',
  productUrl: 'https://example.com/products/marigold-border-study',
} as const;

describe('the EnquiryNotification message (RELEASE-PLAN D2 — "this was the hole")', () => {
  it('given an enquiry, then the studio is told who wrote, about what, and what they said', () => {
    const message = renderEnquiryNotification(NOTIFICATION);
    // It goes to the address from `Setting.studioEmail`, NOT to the customer.
    expect(message.to).toBe('studio@example.com');
    expect(message.text).toContain('Meera');
    expect(message.text).toContain('meera@example.com');
    expect(message.text).toContain('A piece I am looking at');
    expect(message.text).toContain(NOTIFICATION.messageText);
  });

  it('given an enquiry off a PDP, then the ?ref piece slug AND a tappable link travel with it', () => {
    const message = renderEnquiryNotification(NOTIFICATION);
    expect(message.text).toContain('marigold-border-study');
    expect(message.text).toContain('https://example.com/products/marigold-border-study');
  });

  it('given an enquiry NOT off a PDP, then no empty Piece or Link line is left behind', () => {
    const message = renderEnquiryNotification({
      ...NOTIFICATION,
      productSlug: null,
      productUrl: null,
    });
    expect(message.text).not.toContain('Piece:');
    expect(message.text).not.toContain('Link:');
    expect(message.text).toContain(NOTIFICATION.messageText);
  });

  it('given the message, then Reply-To is the SENDER, so one tap answers the customer (D2)', () => {
    // The whole point of D2: `from` is the studio's own sending domain, so without this a
    // "Reply" would mail the studio itself and the customer would never hear back.
    expect(renderEnquiryNotification(NOTIFICATION).replyTo).toBe('meera@example.com');
  });

  it('given no name, then the subject falls back to the address rather than going blank', () => {
    const message = renderEnquiryNotification({ ...NOTIFICATION, senderName: null });
    expect(message.subject).toContain('meera@example.com');
    expect(message.subject).not.toContain('null');
  });

  it('given no topic, then the subject and body omit it instead of printing an empty label', () => {
    const message = renderEnquiryNotification({ ...NOTIFICATION, topicLabel: null });
    expect(message.text).not.toContain('About:');
    expect(message.subject).not.toContain('null');
    expect(message.subject).toContain('Meera');
  });

  it('given a sender name carrying CRLF, then it cannot inject a mail header', () => {
    // Header injection: a "name" of `Meera\r\nBcc: everyone@example.com` is an attempt to make
    // the studio's mail server relay. The subject is a header, so CR/LF is stripped there.
    const hostile = 'Meera\r\nBcc: everyone@example.com';
    const message = renderEnquiryNotification({ ...NOTIFICATION, senderName: hostile });
    expect(message.subject).not.toContain('\r');
    expect(message.subject).not.toContain('\n');
    expect(message.replyTo).not.toContain('\n');
  });

  it('given a sender email carrying CRLF, then Reply-To is collapsed to one line', () => {
    const message = renderEnquiryNotification({
      ...NOTIFICATION,
      senderEmail: 'meera@example.com\r\nBcc: everyone@example.com',
    });
    expect(message.replyTo).not.toContain('\r');
    expect(message.replyTo).not.toContain('\n');
  });

  it('given a hostile body, then it is carried VERBATIM as plain text and never linkified (§19.6.2)', () => {
    const hostile = 'see <script>alert(1)</script> and https://spam.example\nsecond line';
    const message = renderEnquiryNotification({ ...NOTIFICATION, messageText: hostile });
    // The BODY keeps its own line breaks — they are the visitor's words. Only headers are
    // collapsed. And there is no `html` part, so there is no element to author.
    expect(message.text).toContain(hostile);
    expect(Object.keys(message)).toEqual(['to', 'subject', 'text', 'replyTo']);
  });

  it('given a different brand, then nothing is hard-coded (D3)', () => {
    const message = renderEnquiryNotification({ ...NOTIFICATION, brandName: 'Another Name' });
    expect(message.subject).toContain('Another Name');
    expect(message.subject).not.toContain('PREETISINGHARTS');
  });
});

describe('sendBestEffort — the property 14f relies on (§2E)', () => {
  const message: EmailMessage = renderEnquiryAcknowledgement(INPUT);

  it('given a working adapter, then it sends and reports nothing', async () => {
    const sent: EmailMessage[] = [];
    const port: EmailPort = {
      name: 'fake',
      send: (m) => {
        sent.push(m);
        return Promise.resolve({ ok: true, providerMessageId: 'id-1' });
      },
    };
    const failures: string[] = [];
    await sendBestEffort(port, message, (reason) => failures.push(reason));
    expect(sent).toHaveLength(1);
    expect(failures).toEqual([]);
  });

  it('given a THROWING adapter, then send() rejects for a caller who wants to know...', async () => {
    const port: EmailPort = {
      name: 'fake',
      send: () => Promise.reject(new Error('smtp is on fire')),
    };
    await expect(port.send(message)).rejects.toThrow('smtp is on fire');
  });

  it('...and sendBestEffort SWALLOWS it, so it can never poison a transaction', async () => {
    const port: EmailPort = {
      name: 'fake',
      send: () => Promise.reject(new Error('smtp is on fire')),
    };
    const failures: string[] = [];
    await expect(
      sendBestEffort(port, message, (reason) => failures.push(reason)),
    ).resolves.toBeUndefined();
    expect(failures).toEqual(['fake: smtp is on fire']);
  });

  it('given an adapter that rejects with a non-Error, then it is still swallowed and reported', async () => {
    // A hostile adapter is the point of the test: `sendBestEffort` must survive a transport
    // that rejects with something that is not an Error at all.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    const port: EmailPort = { name: 'fake', send: () => Promise.reject('a bare string') };
    const failures: string[] = [];
    await expect(
      sendBestEffort(port, message, (reason) => failures.push(reason)),
    ).resolves.toBeUndefined();
    expect(failures).toEqual(['fake: a bare string']);
  });

  it('given an adapter that refuses honestly, then the refusal is reported and nothing throws', async () => {
    const port: EmailPort = {
      name: 'resend',
      send: () => Promise.resolve({ ok: false, reason: 'unconfigured' }),
    };
    const failures: string[] = [];
    await sendBestEffort(port, message, (reason) => failures.push(reason));
    expect(failures).toEqual(['resend: unconfigured']);
  });
});

describe('core/ imports no vendor SDK (§5 AC 9, canon §3)', () => {
  it('given every file under core/email and core/spam, then none names a vendor', () => {
    const offenders: string[] = [];
    for (const folder of ['email', 'spam']) {
      const dir = path.join(CORE_SRC, folder);
      for (const entry of fs.readdirSync(dir)) {
        const source = fs.readFileSync(path.join(dir, entry), 'utf8');
        for (const line of source.split('\n')) {
          // Import lines only: the comments explain WHY Resend lives in adapters/.
          const match = /(?:from|import|require\()\s*['"]([^'"]+)['"]/.exec(line);
          if (match?.[1] !== undefined && !match[1].startsWith('.')) {
            offenders.push(`${folder}/${entry} imports '${match[1]}'`);
          }
        }
      }
    }
    // core/spam and core/email import NOTHING but their own relative modules.
    expect(offenders).toEqual([]);
  });
});
