import { buildMerchantReturnPolicy, serializeJsonLd, type JsonLdGraph } from '@repo/core';
import { settingsRepository } from '@repo/db/repositories/settings';

import { PRIMARY_MARKET } from '../../../../../lib/market';
import { reportReturnWindowSettingMissing } from '../../../../../lib/observability';

/**
 * The `MerchantReturnPolicy` JSON-LD for `/pages/returns` (phase 12D §2.5, AC 8).
 *
 * `merchantReturnDays` comes from the `returnWindowDays` `Setting` row, read LIVE per request
 * (the route is `force-dynamic`, this is not cached) — so changing the Setting to 21 and
 * reloading shows 21 with no rebuild, exactly as the PDP's copy does. The number and the markup
 * both flow through the SAME `buildMerchantReturnPolicy` the PDP Offer uses, so the two can
 * never disagree (§2.5).
 *
 * A MISSING row is an outage, not a licence to guess: the block is OMITTED (never a fabricated
 * 14), the outage is reported, and the page still renders 200.
 */
export async function ReturnPolicyJsonLd() {
  const days = await settingsRepository.getReturnWindowDays();
  if (days === null) {
    reportReturnWindowSettingMissing();
    return null;
  }
  const graph: JsonLdGraph = {
    '@context': 'https://schema.org',
    '@graph': [buildMerchantReturnPolicy(days, PRIMARY_MARKET)],
  };
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(graph) }}
    />
  );
}
