import { DomainError } from '../errors';

import type { ActionRefusalCode } from './registry';

/**
 * core/actions/errors — the named domain errors the write path throws (phase 32c).
 *
 * Canon §8, Error handling: *errors are named domain errors with a code, mapped to honest,
 * actionable copy.* Never "an error occurred", never a stack trace to a user.
 */

/**
 * Two definition sites claimed one action id.
 *
 * **It throws at MODULE LOAD**, deliberately: phase 44's `check-studio-subset.ts` walks the
 * import graph assuming exactly one definition site per id, and two definitions for one id is two
 * authorisation answers to the same question. A boot that fails loudly beats a registry that
 * quietly kept the second one.
 */
export class DuplicateActionIdError extends DomainError {
  constructor(actionId: string) {
    super(
      'DUPLICATE_ACTION_ID',
      `The action "${actionId}" is already registered. An action id has exactly one definition site.`,
    );
  }
}

/**
 * A definition that cannot satisfy 05 §10.3's contract — no `idempotencyKey` in its schema, or a
 * `versioned` action with no `expectedVersion`. Also thrown at module load, for the same reason.
 */
export class ActionDefinitionInvalidError extends DomainError {
  constructor(actionId: string, why: string) {
    super('ACTION_DEFINITION_INVALID', `The action "${actionId}" cannot be registered: ${why}.`);
  }
}

/**
 * `FR-ADMIN-035` / SM-12 — somebody else saved this row while you were editing.
 *
 * **Never last-write-wins. Never a silent overwrite. Never on a price.** The refusal carries BOTH
 * values, attributed and timed, so §24.3.13's dialog can say *"This changed while you were
 * editing"* / *"On the site now: …"* / *"What you typed: …"* without a second round-trip.
 *
 * The code is `STALE_VERSION`, not `CONFLICT`: `_context.md` §8 and ADM-006 both spell it that
 * way and §24.4.7's `CONFLICT` is the odd one out (phase 32c §2.4, reconciled and reported).
 */
export class StaleVersionError extends DomainError {
  public readonly current: { readonly value: unknown; readonly version: number };
  public readonly submitted: { readonly value: unknown };
  public readonly changedBy: string;
  public readonly changedAt: Date;

  constructor(input: {
    readonly current: { readonly value: unknown; readonly version: number };
    readonly submitted: { readonly value: unknown };
    readonly changedBy: string;
    readonly changedAt: Date;
  }) {
    super('STALE_VERSION', 'This changed while you were editing.');
    this.current = input.current;
    this.submitted = input.submitted;
    this.changedBy = input.changedBy;
    this.changedAt = input.changedAt;
  }
}

/**
 * `PUBLISH_GATE_FAILED` (phase 35c §2.3, ADM-060/ADM-003) — `product.publish` re-ran
 * `evaluatePublishGate` against freshly-loaded DB state and it came back non-empty. The Product
 * stays DRAFT and EVERY unmet condition rides along, so 35f's checklist can render them all at once
 * without a second round-trip. Modelled as its own error — like `StaleVersionError` — because it
 * carries a structured payload the generic `ActionRefusedError` cannot.
 *
 * The `failures` shape is INLINED (not imported from `core/catalog`) so framework-free
 * `core/actions` keeps its zero dependencies; it is structurally the catalog gate's `GateFailure[]`.
 */
export type PublishGateFailure = {
  readonly code: string;
  readonly message: string;
  readonly fieldPath: string;
  readonly mediaId?: string;
};

export class PublishGateFailedError extends DomainError {
  public readonly failures: readonly PublishGateFailure[];

  constructor(failures: readonly PublishGateFailure[]) {
    super(
      'PUBLISH_GATE_FAILED',
      'This piece is not ready to go live yet — there are a few things to finish first.',
    );
    this.failures = failures;
  }
}

/**
 * A handler-side DOMAIN refusal (phase 32d): the caller is fully authorised, but a rule of the
 * domain forbids the act — a sold Piece stays on the site (`FR-STUDIO-051`), a reserved Piece is
 * held by a live checkout (`FR-STUDIO-053`). The kernel translates it to an `ActionFailure` with
 * this exact `code` and copy; it is NOT an authorisation refusal, so the owner sees the real
 * reason. There is no override — a fresh step-up and a reason do not change the answer.
 */
export class ActionRefusedError extends DomainError {
  public readonly refusalCode: ActionRefusalCode;

  constructor(refusalCode: ActionRefusalCode, message: string) {
    super(refusalCode, message);
    this.refusalCode = refusalCode;
  }
}

/**
 * Phase 35e (§2.2, ADM-095/G-2) — `media.upload` / `media.update` refused the alt text INSIDE the
 * action, before any `Media` row was written. It is an `ActionRefusedError` (so the kernel returns
 * it to the owner as `{ ok: false, code: 'ALT_TEXT_REJECTED', message }`, real actionable copy, not
 * an opaque denial) that ALSO carries the specific `AltTextRejection` reason the pure validator
 * gave — `EMPTY`, `TOO_SHORT`, `EQUALS_TITLE`, `EQUALS_FILENAME`, `PLACEHOLDER_WORD` or
 * `PLACEHOLDER_PREFIX` — so a later surface (35f/35h) can point at exactly what went wrong without
 * re-deriving it. `message` is the honest, first-person line the action composed from that reason.
 *
 * The `rejection` type is a STRING LITERAL UNION spelled out here (not imported from `core/media`)
 * so framework-free `core/actions` keeps its zero cross-module dependencies — it is structurally the
 * `AltTextRejection` from `core/media/alt-text`.
 */
export type AltTextRejectionReason =
  | 'EMPTY'
  | 'TOO_SHORT'
  | 'EQUALS_TITLE'
  | 'EQUALS_FILENAME'
  | 'PLACEHOLDER_WORD'
  | 'PLACEHOLDER_PREFIX';

export class AltTextRejectedError extends ActionRefusedError {
  public readonly rejection: AltTextRejectionReason;

  constructor(rejection: AltTextRejectionReason, message: string) {
    super('ALT_TEXT_REJECTED', message);
    this.rejection = rejection;
  }
}
