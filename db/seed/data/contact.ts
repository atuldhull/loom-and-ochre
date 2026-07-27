import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { setting } from '../../schema/ops';
import { seedId } from '../ids';

/**
 * Phase 14f §2B — the `Setting` rows `/pages/contact` and `enquiry.create` read (NN-07).
 *
 * WHY THESE ARE `Setting` ROWS AND NOT LITERALS, AND NOT ENV VARS. Every one of them is a
 * tunable an OWNER changes, which canon NN-07 puts in the `Setting` table by definition:
 *
 *   - `enquirySlaLine` / `studioHoursLine` — FLOW-12.6 REQUIRES the published SLA to be changed
 *     when the studio misses it ("we do not publish a promise we are missing", NN-10). A promise
 *     that needs a deploy to correct is a promise that stays wrong. These two rows are the ONE
 *     source for both the visible page and the acknowledgement email, so the page and the mail
 *     can never quote different promises.
 *   - `studioEmail` / `whatsappNumber` / `instagramHandle` / `studioPostalAddress` — the §5.1.24
 *     section-4 handoffs. **A MISSING ROW SIMPLY OMITS THAT HANDOFF** (AC 14). There is no
 *     literal fallback anywhere in the read path: an invented address is worse than a blank.
 *   - `studioLanguages` — the JSON-LD `contactPoint`'s `availableLanguage` (§17.11.8).
 *
 * Placeholder-realistic values for the placeholder brand (D3 — a literal only ever appears in
 * seed data). The upsert re-affirms the VALUE only and never the soft-delete trio, so a key
 * Aarti has deliberately cleared stays cleared across re-seeds (the 06a posture).
 *
 * `studioPostalAddress` publishes the LOCALITY, REGION and COUNTRY and NO STREET LINE. That is
 * §17.11.8's own ruling, quoted: "A woman running a business alone from home should not be
 * required to publish her street address for a rich result." The shape supports `streetAddress`
 * for the day the studio has a separate premises; the seed does not fill it in.
 *
 * NO PHONE NUMBER. §5.1.24 section 4: "No phone number at v1 … a phone number she cannot answer
 * is worse than none." WhatsApp is a link she answers from her phone; a landline is not.
 */

export const CONTACT_SETTINGS: readonly { key: string; valueJson: unknown }[] = [
  {
    key: 'enquirySlaLine',
    valueJson: 'I reply within one working day, from the studio.',
  },
  {
    key: 'studioHoursLine',
    valueJson: "I'm at the table Monday to Saturday, 10:00 to 18:00 IST. I don't work Sundays.",
  },
  { key: 'studioEmail', valueJson: 'hello@loomandochre.example' },
  // NO WhatsApp number is seeded, deliberately. A `wa.me` link opens a chat to whatever number is
  // present, so ANY placeholder here would message a real stranger on a public deploy. A missing
  // row simply omits the handoff (AC 14, "an invented value is worse than a blank"); the owner
  // sets the real number in Console → Settings at go-live.
  {
    key: 'studioPostalAddress',
    valueJson: {
      streetAddress: null,
      addressLocality: 'Kangra',
      addressRegion: 'Himachal Pradesh',
      postalCode: '176001',
      addressCountry: 'IN',
    },
  },
  // BCP-47. She answers in English and Hindi; asserting a language nobody in the studio speaks
  // would be an unverifiable claim (NN-10).
  { key: 'studioLanguages', valueJson: ['en', 'hi'] },
];

export async function seedContactSettings(tx: Tx): Promise<void> {
  await tx
    .insert(setting)
    .values(
      CONTACT_SETTINGS.map((row) => ({
        id: seedId('setting', row.key),
        key: row.key,
        valueJson: row.valueJson,
        scope: 'GLOBAL' as const,
        updatedBy: null,
      })),
    )
    .onConflictDoUpdate({
      // uq_setting_key_scope. Only the VALUE is re-affirmed — never the soft-delete trio.
      target: [setting.key, setting.scope],
      set: { valueJson: sql`excluded."valueJson"` },
    });
}
