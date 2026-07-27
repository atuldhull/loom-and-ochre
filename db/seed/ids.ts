import { v5 as uuidv5 } from 'uuid';

/**
 * Deterministic fixture ids (NFR-OPS-006: the seed is reproducible — identical ids across
 * machines and re-runs). uuid v5 is name-based: the same (kind, key) pair yields the same
 * uuid on every machine, forever. DM-03's "primary keys are UUID v7" governs the generator
 * for rows the APPLICATION mints at runtime — `newId()` stays v7 and stays the only runtime
 * generator; the seed never calls it (phase 06a §1, adjudicated).
 *
 * The namespace is fixed forever. Changing it changes every fixture id and breaks every
 * test that depends on the seed's stable identifiers.
 */
export const SEED_NAMESPACE = '3f2b1c9a-7d84-5e11-9b3a-0c6d2e4f8a71';

/** `seedId('category', 'wall-decor')` is the same uuid on every machine, forever. */
export const seedId = (kind: string, key: string): string =>
  uuidv5(`${kind}:${key}`, SEED_NAMESPACE);
