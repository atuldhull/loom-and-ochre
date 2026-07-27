import { dbUnpooled, pools } from '../client';
import { seedArtisan } from './data/artisan';
import { seedCapacityBookings } from './data/capacity';
import { seedCategories } from './data/categories';
import { seedCollections } from './data/collections';
import { seedContactSettings } from './data/contact';
import { seedDashboardFixtures } from './data/dashboard';
import { seedAdminLockdown } from './data/lockdown';
import { seedCustomers } from './data/customer';
import { seedMedia } from './data/media';
import { seedOrders } from './data/orders';
import { seedPieces } from './data/pieces';
import { seedProducts } from './data/products';
import { seedTags } from './data/tags';
import { seedProductTags } from './derive-tags';
import { seedEmbeddings } from './embeddings';
import { seedFeaturedScores } from './featured-scores';
import { advanceHumanCodeSequences } from './human-codes';

/**
 * The seed engine: `pnpm db:seed` (phase 06 — deterministic, idempotent, NFR-OPS-006).
 * ONE transaction on the unpooled client; if any part fails, nothing is written. It does
 * not reset — `pnpm db:reset` is a separate, guarded script.
 *
 * Later sub-phases append one seedX(tx) call each, in dependency order, between seedTags
 * and the sequence advance:
 *   06b: products (variants, prices, inventory, pieces, editions, product tags)
 *   06c: media, collections
 *   06d: customers, the order graph
 * advanceHumanCodeSequences stays LAST, always — it derives each sequence's position from
 * the coded rows the earlier calls planted (phase 06a §2.2).
 */
try {
  await dbUnpooled.transaction(async (tx) => {
    await seedCategories(tx);
    await seedTags(tx);
    await seedProducts(tx); // 06b: the 43 paintings, variants, prices, inventory, the Edition
    await seedCapacityBookings(tx); // 09a: the MTO capacity fixtures (month-full + 4-left)
    await seedPieces(tx); // 06b: 32 Pieces + 32 COAs (positional codes)
    await seedProductTags(tx); // 06b: hand-set + the two derived tag types
    await seedMedia(tx); // 06c: the 8-shot recipe + the 6 Collection heroes (before Collections)
    await seedCollections(tx); // 06c: the 6 launch Collections (heroMediaId → the hero rows)
    await seedArtisan(tx); // 10a: the artisan Settings + portrait (the maker-module read)
    await seedContactSettings(tx); // 14f: the SLA/hours copy and the §5.1.24 handoff Settings
    await seedAdminLockdown(tx); // 33f: the kill-switch Setting starts unlocked (never clobbers a live lock)
    await seedCustomers(tx); // 06d: Sneha Rao
    await seedOrders(tx); // 06d: LO-10001, the DM-02 snapshots and the NN-04 round-trip
    await seedDashboardFixtures(tx); // 34b: the Today-dashboard work items + acceptance fixtures
    await seedFeaturedScores(tx); // 07b: §6.5.2 backfill — reads Collections/Media, so late
    await seedEmbeddings(tx); // 10c: embedding backfill — reads Media + ProductTag, so late
    await advanceHumanCodeSequences(tx);
  });
  console.log('seed: complete.');
} catch (error) {
  console.error('seed: FAILED —', error);
  process.exitCode = 1;
} finally {
  await pools.poolUnpooled.end();
  await pools.pool.end();
}
