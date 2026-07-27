import { uuidv7 } from 'uuidv7';

/**
 * DM-03: primary keys are UUID v7 — time-sortable, so an index on `id` is also an index on
 * insertion order. Minted in TypeScript (Drizzle `$defaultFn`), never by a DB default: the
 * generated SQL carries no `DEFAULT` on `id`, and the application always knows the id of the
 * row it is about to insert (audit rows reference entity ids inside the same transaction).
 *
 * The `uuidv7` package, not `crypto.randomUUID()` — that is v4, and v4 keys fragment a
 * B-tree. The package also guarantees monotonic ordering within a millisecond via its
 * internal counter, which the ids test asserts over 1,000 back-to-back mints.
 */
export const newId = (): string => uuidv7();
