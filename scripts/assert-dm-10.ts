import { schemaTypes } from '../sanity/schema';

import { collectBannedPaths } from './dm-10-gate';

/**
 * The DM-10 CI gate (phase 12A §2.2). Walks every exported Sanity schema type and exits
 * NON-ZERO the moment a price-, stock-, availability-, customer-, order-, payment- or
 * permission-shaped field name or type appears anywhere in them — including three levels
 * deep. This is the only thing standing between Sanity and a price (DM-10).
 *
 * Wired as `pnpm assert:dm-10` and as the required CI step `dm-10-cms-boundary`.
 */
const offending = collectBannedPaths(schemaTypes);

if (offending.length > 0) {
  console.error('DM-10 CMS boundary breached — Sanity must never hold commercial data.');
  console.error('The following fields trip the banned pattern (canon §7.x DM-10):');
  for (const path of offending) {
    console.error(`  ✗ ${path}`);
  }
  console.error(`\n${offending.length} offending field(s). Move commercial data to Postgres.`);
  process.exit(1);
}

console.log(`DM-10 CMS boundary holds: ${schemaTypes.length} schema types clean, no banned field.`);
