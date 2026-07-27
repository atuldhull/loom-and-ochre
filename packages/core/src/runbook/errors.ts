import { DomainError } from '../errors';

/**
 * core/runbook/errors — the named error a malformed Runbook entry throws (phase 34e §2.2/§6).
 *
 * Canon §8, Error handling: a named domain error with a code, never a bare `throw new Error`. This
 * one is thrown at BUILD TIME — the console loader and `scripts/check-runbook-coverage.ts` both
 * parse the entries as they load them, so a frontmatter typo, a missing title or an id that does
 * not match its filename is a loud build failure, **never a silently dropped entry** (§6: a
 * malformed entry is a build-time failure, never a silent drop). A Runbook that quietly lost the
 * "refund an order" page is worse than one that failed to build.
 */
export class RunbookEntryInvalidError extends DomainError {
  constructor(id: string, why: string) {
    super('RUNBOOK_ENTRY_INVALID', `The Runbook entry "${id}" cannot be read: ${why}.`);
  }
}
