/**
 * core/enquiry — the pure domain of a message to the studio (phase 14f).
 *
 * The topic list and the message cap only. The WRITE lives in `actions/enquiry.ts` behind
 * 14e's `mutation()` wrapper; the spam defence lives in `core/spam`; the acknowledgement and
 * the studio notification live in `core/email`. Nothing here touches a framework, a vendor SDK
 * or an ORM type.
 */

export {
  ENQUIRY_MESSAGE_MAX_LENGTH,
  ENQUIRY_TOPICS,
  isEnquiryTopic,
  ORDER_TOPICS,
  topicAsksForOrderNumber,
} from './topics';
export type { EnquiryTopic } from './topics';
export { whatsappEnquiryHref } from './whatsapp';
