import type { ZodType } from 'zod';

import type { ActorMode, Capability } from '../access';
import type { GuardedActionClass } from '../authz/guarded-actions';

import { ActionDefinitionInvalidError, DuplicateActionIdError } from './errors';

/**
 * core/actions/registry — THE action registry's types, and the one store behind them
 * (phase 32c §2.1; PRD §24.2.3, `docs/prd/05-pages-admin-and-dashboard.md` §10.3).
 *
 * **05 §10.3 is the contract and it outranks §24.2.3 where they disagree**: every action takes
 * `idempotencyKey`, `expectedVersion` (where versioned) and `reason` (where guarded), and
 * returns `{ ok, entity, auditId }`.
 *
 * FRAMEWORK-FREE, like the rest of `core/`: no React, no Next, **no Drizzle type**, no `any`, no
 * clock, no `process.env`. `Tx` below is a hand-written PORT — the one method a handler's
 * repository actually calls — so the registry can describe a transactional handler without ever
 * naming an ORM. `actions/_kernel/` passes Drizzle's transaction in as that interface; the kernel
 * owns the ORM and this file never learns its name.
 *
 * **Deliberately absent from the core barrel** (`packages/core/src/index.ts`), exactly like
 * `access`, `authz` and `audit`: the barrel is pulled into the public storefront bundle and
 * nothing about the admin write path belongs there (`SEC-201` part 3). Reachable only at
 * `@repo/core/actions`.
 */

/** `domain.verb` (canon §8, Naming) — `product.update`, `piece.softDelete`. */
export type ActionId = string;

/**
 * THE TRANSACTION PORT.
 *
 * A handler never opens a transaction, never commits and never rolls back — the kernel does all
 * three, so that the entity change and its `AuditLog` row are written in one transaction or
 * neither is (canon §6 rule 8). All a handler does with this value is hand it to a repository.
 *
 * `execute` is declared with METHOD syntax on purpose: TypeScript checks method parameters
 * bivariantly, so a real Drizzle transaction — whose `execute` takes an `SQL`, not an `unknown` —
 * satisfies this port without a cast and without `core/` importing `drizzle-orm`.
 */
export type Tx = {
  execute(query: unknown): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
};

/**
 * The four request fields the write path reads, and there are no others.
 *
 * It is the same shape phase 31's `AdminActionRequest` already has, declared here as plain data
 * so `core/` can describe a runner without importing the console. **There is no field here that
 * could carry `isAdmin`, `mode`, `role`, `confirmed` or `stepUp`** (AC-S5) — the structural form
 * of "the payload is never the authority".
 */
export type ActionRequest = {
  readonly origin: string | null;
  readonly cookieHeader: string | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
};

/** The canon nouns an action may write a ledger row about (canon §8.2). A closed list. */
export type AuditEntityName =
  | 'Product'
  | 'ProductVariant'
  | 'VariantPrice'
  | 'Piece'
  | 'Edition'
  | 'Media'
  | 'Collection'
  | 'Order'
  | 'CommissionRequest'
  | 'Setting'
  | 'AdminUser'
  | 'AuditLog';

/** The closed set of owner alerts canon §6 rule 8 names. A row is written; nothing is delivered. */
export type ActionAlertType = 'PRICE_CHANGE' | 'DELETION' | 'REFUND' | 'NEW_DEVICE_SIGNIN';

/**
 * Everything a handler is allowed to know about who is calling it. **Every field was derived
 * server-side**: `actorId` and `sessionId` came from the `Session` row, `mode` came from
 * `deriveMode` (32a), and `at` is the kernel's one clock reading for the whole call.
 */
export type ActionContext = {
  readonly actionId: ActionId;
  /** `AdminUser.id`. Never a value the caller sent. */
  readonly actorId: string;
  readonly sessionId: string;
  /** Derived by `core/access`'s `deriveMode`, never asserted (`FR-MODE-002`). */
  readonly mode: ActorMode;
  /** Canon #35's ledger mode. `STUDIO` arrives with phase 44's surface derivation. */
  readonly auditMode: 'CONSOLE' | 'STUDIO';
  /** ONE clock reading, shared by the mutation and its ledger row so they cannot disagree. */
  readonly at: Date;
  readonly ip: string | null;
  readonly userAgent: string | null;
  /** The trimmed, non-empty reason, or `null` when the action does not require one. */
  readonly reason: string | null;
  /** 05 §10.3's correlation value. A CORRELATION value — never a privilege (DM-11). */
  readonly idempotencyKey: string;
  /**
   * The session's per-class step-up timestamps (`Session.factorsJson.stepUpAt`), read from the
   * database by the gate. Phase 32e's `audit.undo` needs it to enforce the INHERITED step-up
   * class at call time: undoing a `PRICE` change demands a fresh `PRICE` step-up even though
   * `audit.undo`'s own definition carries none. Never a value the caller sent.
   */
  readonly stepUpAt: Readonly<Record<string, string>>;
};

/**
 * What a handler returns. `before`/`after` are the ledger's payloads (the kernel redacts and
 * money-serialises them on the way in); `entity` is what the caller gets back; `entityId` is the
 * row the ledger names.
 */
export type ActionHandlerResult<E> = {
  readonly before: unknown;
  readonly after: unknown;
  readonly entity: E;
  readonly entityId: string;
  /**
   * Phase 32e — override the ledger row's `entityType` (default: the definition's `auditEntity`).
   * `audit.undo` sets it to the ORIGINAL entity's type so the undo row lands "on that entity" and
   * the "exactly two rows for the entity" invariant holds.
   */
  readonly entityType?: string;
  /**
   * Phase 32e — `audit.undo` sets this to the id of the row it reverses. The kernel writes it into
   * the ONE ledger row it already writes, so the undo is a single new append-only row with
   * `undoesAuditId` set — never an UPDATE of the original, and never a second cascaded row.
   */
  readonly undoesAuditId?: string;
  /**
   * Phase 32e — override the owner alert the kernel raises (default: the definition's own `alert`).
   * `audit.undo` sets it to the UNDONE action's alert, so undoing a price change alerts the owner
   * exactly as the change did (canon §6 rule 8) even though `audit.undo` carries no alert of its
   * own. The alert lands on the ORIGINAL entity (`entityType`/`entityId` above), never on `AuditLog`.
   */
  readonly alert?: ActionAlertType | undefined;
};

/** 05 §10.3's success envelope. Every action returns exactly this on the happy path. */
export type ActionSuccess<E> = {
  readonly ok: true;
  readonly entity: E;
  readonly auditId: string;
};

/**
 * Every refusal, as a VALUE with a named code (canon §8, Error handling).
 *
 * **Which code the caller SEES is governed by `SEC-228`**, and the kernel — not this type —
 * decides: `NOT_PERMITTED` to anybody without a valid, fully-authenticated admin session,
 * whatever the real reason was; the actionable code only to the owner at her own Console, so the
 * UI can prompt. Two different callers, not a contradiction.
 */
/**
 * A HANDLER-side domain refusal (phase 32d): the caller is fully authorised and stepped-up, but
 * the act is refused by a rule of the domain itself — a sold Piece may never be deleted
 * (`FR-STUDIO-051`), a Piece a live checkout is holding may not be (`FR-STUDIO-053`). Distinct
 * from `NOT_PERMITTED` (an authorisation refusal) and disclosed to the owner with real copy, since
 * she IS authorised and the reason is actionable.
 */
export type ActionRefusalCode =
  | 'PIECE_SOLD_NOT_DELETABLE'
  | 'PIECE_RESERVED'
  // Phase 32e — the undo engine's domain refusals. NOT_UNDOABLE: the original action's
  // `undoable` flag is false (a sent email, a captured payment, a dispatched shipment, an erased
  // record — or, today, `product.restore`). ALREADY_UNDONE: a row whose id already appears as
  // some other row's `undoesAuditId` (the projection), so a second undo would write a third row.
  | 'NOT_UNDOABLE'
  | 'ALREADY_UNDONE'
  // Phase 33c — `product.updatePrice`'s handler-side domain refusals (§24.4.4/5). Each is thrown
  // as an `ActionRefusedError` inside the transaction, so the mutation rolls back and nothing is
  // written. `PRICE_NOT_POSITIVE`: a zero price (a negative never parses). `PRICE_UNCHANGED`: the
  // price read `FOR UPDATE` already equals the new one (a no-op must not spend a token or write a
  // row claiming a change). `PRICE_CONFIRMATION_INVALID`: the intent token is stale, forged,
  // expired, replayed, cross-bound, or presented before its step-up — every token failure collapses
  // to this ONE code so a client learns only "that confirmation is no good". `PRICE_RETYPE_MISMATCH`:
  // the guard tripped and the re-typed amount does not equal the new price.
  | 'PRICE_NOT_POSITIVE'
  | 'PRICE_UNCHANGED'
  | 'PRICE_CONFIRMATION_INVALID'
  | 'PRICE_RETYPE_MISMATCH'
  // Phase 33f — `admin.unlockStudio`'s typed-confirmation refusal. The owner did not type `UNLOCK`
  // (compared case- and punctuation-insensitively); a domain refusal, like `PRICE_RETYPE_MISMATCH`.
  | 'UNLOCK_CONFIRMATION_INVALID'
  // Phase 35c — `product.create` refuses MADE_TO_ORDER / PRE_ORDER from the three-question start:
  // their DB-required fields (monthly capacity / release date) are phase 36's editor and cannot be
  // supplied from {title, availabilityType, categoryId} alone. Honest, actionable, no fabrication.
  | 'AVAILABILITY_NOT_YET_CREATABLE'
  // Phase 35d — `product.updateSlug`'s domain refusals. `SLUG_TAKEN`: the new address is already a
  // live Product's slug or already a live `Redirect.fromPath` (checked in the action, before
  // `createRedirect`). The next four are phase 15d's `createRedirect` refusals, surfaced verbatim —
  // the action re-implements none of them: `REDIRECT_LOOP` / `REDIRECT_SELF` (RD-3), the RD-5
  // `REDIRECT_SOLD_PIECE` (a sold Piece's address is never redirected), and `REDIRECT_EXISTS` (the
  // old address already answers a live `Redirect`). `PUBLISH_DATE_IN_PAST`: `product.schedule`
  // refuses a `publishedAt` that has already gone by.
  | 'SLUG_TAKEN'
  | 'REDIRECT_LOOP'
  | 'REDIRECT_SELF'
  | 'REDIRECT_SOLD_PIECE'
  | 'REDIRECT_EXISTS'
  | 'PUBLISH_DATE_IN_PAST'
  // Phase 35g.1 §A — `product.update`'s tag-assignment refusal. A `tags` key that does not resolve
  // to a live, NON-derived `Tag` row (an unknown slug, an unknown type, or a derived type that is
  // never hand-set) refuses the whole edit — no free-text tag creation, no half-tagged Product.
  | 'UNKNOWN_TAG'
  // Phase 35e — the media write path's handler-side domain refusals. `ALT_TEXT_REJECTED`:
  // `media.upload` / `media.update` ran `validateAltText` (35b) against the LIVE Product title, the
  // stored `originalFilename` and the `cloudinaryPublicId`, and it came back non-null (G-2, ADM-095)
  // — carried by `AltTextRejectedError`, which also names the specific `AltTextRejection`. NO Media
  // row is written. `MEDIA_UPLOAD_NOT_READY`: `media.upload` was called for a `MediaUpload` row that
  // is not `UPLOADED` yet (still PENDING/UPLOADING/FAILED, or missing its Cloudinary facts) — a
  // staged upload becomes a Media row only once Cloudinary has the bytes (35e §2.2).
  | 'ALT_TEXT_REJECTED'
  | 'MEDIA_UPLOAD_NOT_READY'
  // Phase 49C — `media.upload`'s content refusal, run on the confirm step BEFORE any Media row is
  // written (UP-5/UP-6). The staged image failed the upload policy: an unreadable/unknown file, a
  // rejected format (SVG), a below-`minPx` thumbnail, an over-`maxPx` image, or an over-100 MP
  // decompression bomb. Carries honest, specific copy per reason (`UploadRejection.message`); NO
  // Media row is written, exactly like `ALT_TEXT_REJECTED`.
  | 'UPLOAD_REJECTED'
  // Phase 34f — `studioProfile.update`'s no-op refusal. The submitted patch changed nothing (every
  // provided value already equals what is stored, or the patch carried no identity key at all).
  // Like `PRICE_UNCHANGED`: a write that changes nothing must not spend a version or write a ledger
  // row claiming a change (§2.3: "Empty patch ⇒ reject; there is nothing to audit").
  | 'PROFILE_UNCHANGED';

export type ActionFailure =
  | { readonly ok: false; readonly code: 'NOT_PERMITTED'; readonly message: string }
  | { readonly ok: false; readonly code: ActionRefusalCode; readonly message: string }
  | { readonly ok: false; readonly code: 'STEP_UP_REQUIRED'; readonly message: string }
  | {
      readonly ok: false;
      readonly code: 'RECOVERY_COOLDOWN';
      readonly until: string;
      readonly message: string;
    }
  | { readonly ok: false; readonly code: 'MAINTENANCE_READ_ONLY'; readonly message: string }
  // Phase 32e §2.3 — the write-path velocity limits. `DELETION_LIMIT_REACHED` is HARD (blocked,
  // an owner alert raised); `VELOCITY_SOFT_LIMIT` is SOFT (the caller continues after a fresh
  // step-up, which the UI prompts for).
  | { readonly ok: false; readonly code: 'DELETION_LIMIT_REACHED'; readonly message: string }
  | { readonly ok: false; readonly code: 'VELOCITY_SOFT_LIMIT'; readonly message: string }
  | { readonly ok: false; readonly code: 'INVALID_INPUT'; readonly message: string }
  // Phase 33f — the KILL SWITCH, refused by the kernel's lockdown check (after the mode is derived,
  // scoped to admin modes; the storefront's separate write path is untouched, so the shop keeps
  // selling — SEC-242). `STUDIO_LOCKED` while the studio is locked (every admin mutation but
  // `admin.unlockStudio`); `STUDIO_COOLDOWN` in the 5-minute window after a release (SEC-244).
  // `lockedAt`/`until` are ISO-8601 — the UI formats the time; the server never guesses a timezone.
  | { readonly ok: false; readonly code: 'STUDIO_LOCKED'; readonly lockedAt: string | null; readonly message: string }
  | { readonly ok: false; readonly code: 'STUDIO_COOLDOWN'; readonly until: string; readonly message: string }
  | {
      readonly ok: false;
      readonly code: 'STALE_VERSION';
      /** What is on the site right now, and the version it carries (`FR-ADMIN-035`, SM-12). */
      readonly current: { readonly value: unknown; readonly version: number };
      /** What the caller typed. Never written; never silently merged. */
      readonly submitted: { readonly value: unknown };
      /** Attribution from the newest ledger row for the entity (§24.3.13). */
      readonly changedBy: string;
      /** ISO-8601. The UI formats it ("12:02"); the server never guesses a timezone. */
      readonly changedAt: string;
      readonly message: string;
    }
  // Phase 35c — `product.publish` re-ran `evaluatePublishGate` server-side and it refused. The
  // Product stays DRAFT; EVERY unmet condition rides in `failures` (ADM-003), each a stable
  // SCREAMING_SNAKE `code`, a plain-voice `message`, a `fieldPath` and `mediaId` on photo failures.
  | {
      readonly ok: false;
      readonly code: 'PUBLISH_GATE_FAILED';
      readonly failures: readonly {
        readonly code: string;
        readonly message: string;
        readonly fieldPath: string;
        readonly mediaId?: string;
      }[];
      readonly message: string;
    };

export type ActionResult<E> = ActionSuccess<E> | ActionFailure;

/** What `defineAction` returns: the ONE callable behind an action id. */
export type ActionRunner<E> = (input: unknown, request: ActionRequest) => Promise<ActionResult<E>>;

/**
 * ONE ACTION, DECLARED ONCE.
 *
 * **`guarded` and `stepUpClass` are two different things** — §24.2.3 prints them as two columns
 * and they genuinely differ (`broadcast.send` is guarded with NO step-up; `admin.lockStudio` is
 * step-up-free by design). **Never derive one from the other.** `stepUpClass` is what the kernel
 * hands phase 31's `evaluateAdminAction` as `spec.guarded`, and that is what makes step-up
 * per-class (`SEC-ADM-07`) and what makes the recovery cool-down (`COOLDOWN_BLOCKED`) apply.
 *
 * **The typed confirmation is a UI affordance and is NEVER a payload field.** `{ confirmed:true }`
 * is on AC-S5's forged-key list; a server that read it would fail its own acceptance test.
 * `guarded: true` means the SERVER demands a reason, a step-up and the alert.
 */
export type ActionDefinition<I, E> = {
  readonly id: ActionId;
  /** From `core/access` (32a). The kernel checks it with `can()`; nothing here re-derives it. */
  readonly capability: Capability;
  /** Typed confirm in the UI + reason + owner alert. NOT the same question as `stepUpClass`. */
  readonly guarded: boolean;
  /** PRESENT ⇒ a fresh passkey assertion is required, AND names the class it must be fresh FOR. */
  readonly stepUpClass?: GuardedActionClass;
  /** A non-empty, trimmed `reason` must be in the payload. */
  readonly reasonRequired: boolean;
  /** May Studio Mode call it (SM-11's subset)? Phase 44's `check-studio-subset.ts` reads this. */
  readonly studio: boolean;
  /** `false` for a sent email, a captured payment, a dispatched shipment, an erasure. */
  readonly undoable: boolean;
  readonly auditEntity: AuditEntityName;
  readonly alert?: ActionAlertType;
  /** ⇒ the input carries `expectedVersion` and the repository writes `WHERE "version" = $n`. */
  readonly versioned: boolean;
  /**
   * The action's OWN input schema — and it must be `.strict()`, must carry `idempotencyKey`, and
   * must carry `expectedVersion` when `versioned`. The first two are checked at registration
   * (below); strictness is proven by the registry-iterating adversarial suite, which calls every
   * registered action with `{isAdmin:true,…}` and requires a rejection (AC-S5).
   */
  readonly schema: ZodType<I>;
  /**
   * `SEC-229`, matrix column **O** — entity ownership / scope. Runs BEFORE validation, on the raw
   * payload, and must be defensive about it. `false` produces the SAME generic denial as a missing
   * capability: a 403 that confirmed the record exists would be an IDOR oracle.
   *
   * Absent means "this action has no cross-actor scope to check" — true of every Console action on
   * a single-owner shop, and NOT true of `enquiries.write`, which a `CUSTOMER` holds for their own
   * thread only.
   */
  readonly scope?: (ctx: ActionContext, input: unknown) => Promise<boolean>;
  readonly handler: (ctx: ActionContext, tx: Tx, input: I) => Promise<ActionHandlerResult<E>>;
  /**
   * Declared now, called by NOBODY until 32e. An undo is a NEW ledger row carrying
   * `undoesAuditId` (canon §6 rule 8); there is no `isUndone` flag and there never will be.
   */
  readonly applyUndo?: (
    ctx: ActionContext,
    tx: Tx,
    entityId: string,
    before: unknown,
  ) => Promise<unknown>;
};

/**
 * The type-erased view the registry stores and the adversarial suite iterates. It is the same
 * object; only the input and entity types are widened, because a heterogeneous list cannot keep
 * them.
 */
export type RegisteredAction = Omit<
  ActionDefinition<unknown, unknown>,
  'schema' | 'handler' | 'scope' | 'applyUndo'
> & {
  readonly schema: ZodType;
  readonly scope?: (ctx: ActionContext, input: unknown) => Promise<boolean>;
  readonly handler: (
    ctx: ActionContext,
    tx: Tx,
    input: unknown,
  ) => Promise<ActionHandlerResult<unknown>>;
  readonly applyUndo?: (
    ctx: ActionContext,
    tx: Tx,
    entityId: string,
    before: unknown,
  ) => Promise<unknown>;
  /** The kernel-built callable. `listActions()[n].run(...)` is how the suite calls an action. */
  readonly run: ActionRunner<unknown>;
};

/**
 * THE ONE STORE. Module-level, and that is the point: an action registered anywhere in the
 * process is visible to `listActions()`, which is what the adversarial suite iterates.
 *
 * **There is no allowlist and no opt-out.** An action that could hide from `listActions()` would
 * be a hole in the only thing standing between this build and an unaudited write.
 */
const REGISTRY = new Map<ActionId, RegisteredAction>();

/**
 * Register one action. **Throws at module load on a duplicate id** — phase 44's
 * `check-studio-subset.ts` walks the import graph assuming exactly one definition site per id,
 * and two definitions for one id is two authorisation answers to one question.
 *
 * Called only by `actions/_kernel/define-action.ts`. Nothing else registers.
 */
export function registerAction<I, E>(
  definition: ActionDefinition<I, E>,
  run: ActionRunner<E>,
): void {
  if (REGISTRY.has(definition.id)) {
    throw new DuplicateActionIdError(definition.id);
  }

  assertSchemaCarriesEnvelope(definition);

  // The ONE erasure in this file, and it is a widening of two type parameters on an object we
  // just built — not an `any`, and not a claim about anything the compiler could have checked.
  REGISTRY.set(definition.id, {
    ...definition,
    run,
  } as unknown as RegisteredAction);
}

/**
 * Every registered action, in registration order. **No filter, no allowlist, no opt-out.**
 *
 * The array is a fresh copy so that a caller cannot splice an action out of the registry the
 * adversarial suite is about to iterate.
 */
export function listActions(): readonly RegisteredAction[] {
  return [...REGISTRY.values()];
}

export function getAction(id: ActionId): RegisteredAction | undefined {
  return REGISTRY.get(id);
}

/**
 * 05 §10.3: *"every action, without exception"* takes an `idempotencyKey`, and a versioned action
 * takes an `expectedVersion`. Checked HERE, at registration — i.e. at module load, in CI, on the
 * developer's machine — rather than at the first call in production.
 *
 * It reads the Zod object's shape and nothing else. A schema that is not an object shape simply
 * cannot express the envelope, which is why that is refused too.
 */
function assertSchemaCarriesEnvelope<I, E>(definition: ActionDefinition<I, E>): void {
  const shape: unknown = (definition.schema as { shape?: unknown }).shape;
  if (shape === null || typeof shape !== 'object') {
    throw new ActionDefinitionInvalidError(
      definition.id,
      'its schema is not an object schema, so it cannot carry `idempotencyKey`',
    );
  }

  const keys = Object.keys(shape);
  if (!keys.includes('idempotencyKey')) {
    throw new ActionDefinitionInvalidError(
      definition.id,
      'its schema has no `idempotencyKey` (05 §10.3: every action, without exception)',
    );
  }

  if (definition.versioned && !keys.includes('expectedVersion')) {
    throw new ActionDefinitionInvalidError(
      definition.id,
      'it is versioned but its schema has no `expectedVersion` — a missing one must be a ' +
        'validation failure, never a licence to overwrite (FR-ADMIN-035)',
    );
  }
}
