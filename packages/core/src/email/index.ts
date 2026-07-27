/**
 * core/email — the transactional-email port and the two messages phase 14e needs: the
 * acknowledgement to the CUSTOMER (§2E) and the notification to the STUDIO (RELEASE-PLAN D2,
 * without which M1 is not publishable). Phase 27 owns the rest of email infrastructure;
 * nothing here anticipates it.
 */

export { sendBestEffort } from './port';
export type { EmailMessage, EmailPort, EmailSendResult } from './port';

export { renderEnquiryAcknowledgement } from './enquiry-acknowledgement';
export type { EnquiryAcknowledgementInput } from './enquiry-acknowledgement';

export { renderEnquiryNotification } from './enquiry-notification';
export type { EnquiryNotificationInput } from './enquiry-notification';
