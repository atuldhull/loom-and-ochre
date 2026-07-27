/**
 * The ONLY file in db/seed/ allowed to read the system clock (phase 06a §2.4). Every
 * relative date a later sub-phase seeds (releaseDate, placedAt, soldAt) is derived from
 * seedToday(), so the whole fixture set shares one notion of "today" and the acceptance
 * grep (Math.random | crypto.randomUUID | Date.now confined to this file) stays true.
 */

/** Start of the current day, UTC. */
export function seedToday(): Date {
  const now = new Date(Date.now());
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
