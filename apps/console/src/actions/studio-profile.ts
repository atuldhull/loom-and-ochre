import 'server-only';

import {
  ActionRefusedError,
  ExpectedVersionSchema,
  IdempotencyKeySchema,
  ReasonSchema,
  StaleVersionError,
  type ActionContext,
  type Tx,
} from '@repo/core/actions';
import { PROFILE_KEY_BY_NAME, PROFILE_KEY_NAMES, type ProfileKey } from '@repo/core/settings';
import { findLatestForEntity } from '@repo/db/repositories/audit';
import {
  readStudioProfileForUpdate,
  upsertStudioProfileValue,
} from '@repo/db/repositories/studio-profile';
import { z } from 'zod';

import { consoleDatabase } from '../server/database';

import { defineAction } from './_kernel/define-action';

/**
 * actions/studio-profile — `studioProfile.update`, the ONE write path for the owner's identity
 * (phase 34f §2.3; NN-07, D2, canon §6 rule 8, SM-01).
 *
 * Aarti edits her shop name, tagline, legal entity, business address and tax id (34g) alongside her
 * name, town, one-line, years, portrait, email, WhatsApp, Instagram and postal address (34f) through
 * THIS action and no other: the kernel does session → mode → capability →
 * step-up → reason → strict Zod; this handler validates each value against the ONE registry
 * (`@repo/core/settings`), writes each changed `Setting` row in ONE transaction with
 * `updatedBy = the acting admin`, and hands the kernel ONE `AuditLog` row carrying a per-key
 * old→new diff (never a whole-profile blob).
 *
 * **A PARTIAL patch.** The form sends the fields it holds; the handler writes only the keys that
 * actually changed. A patch that changes nothing — or that carries no identity key at all — is
 * refused `PROFILE_UNCHANGED` (there is nothing to audit). An unknown key is rejected by the
 * strict schema (a forged payload writes nothing).
 *
 * **Optimistic concurrency across the nine rows** uses ONE aggregate version (the sum of the rows'
 * `version`s): a second device's edit to ANY of the nine moves the aggregate, so a stale save is
 * refused `STALE_VERSION` and surfaced by 34d's conflict dialog — never a silent last-write-wins.
 *
 * **Deviations from the 34f prompt, the disk-correct way, flagged in the report:**
 *  - **`studio: false`.** The prompt's binding row says `studio: allowed`, but the capability
 *    `settings.write` is OWNER_CONSOLE-only on disk (SM-11 / D11, `core/access/capabilities.ts`),
 *    so a Studio-mode call is denied at the gate regardless. Declaring `studio: true` would make
 *    the flag a lie about a subset the capability forbids, and it would disagree with 40a's
 *    identical-capability `setting.update` (also `studio: ⛔`). Disk + canon win.
 *  - **No `alert`.** The prompt allows `SETTING_CHANGE` only if that alert already exists; the
 *    action alert union is `PRICE_CHANGE | DELETION | REFUND | NEW_DEVICE_SIGNIN` (four), and the
 *    `AlertType` enum is permanently closed at eight (33d). So no alert — no ninth type is added.
 *  - **No cache revalidation here.** The public surfaces that read these rows (`/studio`,
 *    `/pages/contact`) are `force-dynamic` and live on a SEPARATE origin; the Console cannot
 *    revalidate the storefront's cache and does not need to (AC 5 holds by the live read).
 */

/**
 * The whole profile is ONE audited entity, so its `AuditLog` rows share ONE `entityId` — a fixed,
 * synthetic uuid (there is no single `Setting` row that IS the profile). `findLatestForEntity`
 * uses it to attribute a conflict, and 32e's undo lands its row on it.
 */
export const STUDIO_PROFILE_ENTITY_ID = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f';

/** Copy in the studio's first-person voice — the owner is authorised, so she sees the honest reason. */
const PROFILE_UNCHANGED_MESSAGE =
  'Nothing on the profile changed, so there was nothing to save.';

/**
 * The transaction seam, behind a test hook. Production ALWAYS runs the real
 * `dbUnpooled.transaction` (the same one the kernel would default to). The seam exists for ONE
 * reason: to PROVE canon §6 rule 8 for this action — a forced `AuditLog` write failure rolls the
 * setting writes back — which cannot be exercised without a tx whose audit insert throws. This
 * binding is never reassigned in production (mirrors `actions/price.ts`'s intent-token seam).
 */
type TransactionRunner = <T>(run: (tx: Tx) => Promise<T>) => Promise<T>;
const defaultTransaction: TransactionRunner = (run) =>
  consoleDatabase.dbUnpooled.transaction((tx) => run(tx));
let transactionForTests: TransactionRunner | null = null;

/** TEST SEAM ONLY. Pass `null` to restore the real, committing transaction. */
export function __setStudioProfileTransactionForTests(runner: TransactionRunner | null): void {
  transactionForTests = runner;
}

// The action's input: the nine identity keys (each optional — a partial patch), every one carrying
// its registry Zod schema (the SINGLE source of truth), plus 05 §10.3's envelope. `.strict()` so an
// unknown key is a parse failure (a forged payload). NO top-level `.refine` — the kernel reads the
// object's `.shape` to assert the envelope, and a refinement would erase it; the "at least one
// changed key" rule lives in the handler instead.
const StudioProfileUpdateSchema = z
  .object({
    // Brand + Business (34g) — the same one write path, validated against the same one registry.
    // `legalEntityName`/`businessAddress`/`taxId` are legally-binding text, treated like `studioEmail`.
    brandName: PROFILE_KEY_BY_NAME.brandName.schema.optional(),
    brandTagline: PROFILE_KEY_BY_NAME.brandTagline.schema.optional(),
    legalEntityName: PROFILE_KEY_BY_NAME.legalEntityName.schema.optional(),
    businessAddress: PROFILE_KEY_BY_NAME.businessAddress.schema.optional(),
    taxId: PROFILE_KEY_BY_NAME.taxId.schema.optional(),
    artisanName: PROFILE_KEY_BY_NAME.artisanName.schema.optional(),
    studioTown: PROFILE_KEY_BY_NAME.studioTown.schema.optional(),
    artisanOneLine: PROFILE_KEY_BY_NAME.artisanOneLine.schema.optional(),
    artisanYearsPractising: PROFILE_KEY_BY_NAME.artisanYearsPractising.schema.optional(),
    artisanPortraitMediaId: PROFILE_KEY_BY_NAME.artisanPortraitMediaId.schema.optional(),
    studioEmail: PROFILE_KEY_BY_NAME.studioEmail.schema.optional(),
    whatsappNumber: PROFILE_KEY_BY_NAME.whatsappNumber.schema.optional(),
    instagramHandle: PROFILE_KEY_BY_NAME.instagramHandle.schema.optional(),
    studioPostalAddress: PROFILE_KEY_BY_NAME.studioPostalAddress.schema.optional(),
    // Guarded ⇒ `.strict()` must LIST `reason` (the kernel reads it from the raw payload).
    reason: ReasonSchema,
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  // No `confirmed`, no `stepUp`, no `mode`, no `isAdmin` — a client-supplied flag authorises
  // nothing (AC-S5), and an unknown key is a parse failure.
  .strict();

type StudioProfileUpdateInput = z.output<typeof StudioProfileUpdateSchema>;

/** What the caller (and 34d's form, for re-baselining) gets back: the nine values + the new version. */
export type StudioProfileEntity = {
  readonly values: Readonly<Record<ProfileKey, unknown>>;
  readonly version: number;
};

export const updateStudioProfile = defineAction<StudioProfileUpdateInput, StudioProfileEntity>({
  id: 'studioProfile.update',
  capability: 'settings.write',
  guarded: true,
  // The registry's existing DEFAULT class for a settings change (NOT PRICE — nothing here is
  // money-adjacent). `SETTINGS` is a `GuardedActionClass` on disk and is in `COOLDOWN_BLOCKED`.
  stepUpClass: 'SETTINGS',
  reasonRequired: true,
  // See the header — the capability is Console-only on disk (SM-11), so this matches reality.
  studio: false,
  undoable: true,
  auditEntity: 'Setting',
  versioned: true,
  schema: StudioProfileUpdateSchema,
  handler: updateStudioProfileHandler,
}, {
  // Identical to the kernel's own default in production; only a test ever swaps it (above).
  transaction: (run) => (transactionForTests ?? defaultTransaction)(run),
});

async function updateStudioProfileHandler(
  context: ActionContext,
  tx: Tx,
  input: StudioProfileUpdateInput,
): Promise<{
  before: unknown;
  after: unknown;
  entity: StudioProfileEntity;
  entityId: string;
}> {
  // The keys the patch actually carries (present, even if `null` — a cleared optional key). A key
  // the form did not send parses to `undefined` (Zod keeps absent optionals as undefined), so it is
  // NOT part of the patch; a cleared key arrives as `null` and IS. Unknown keys never reach here:
  // `.strict()` rejected them.
  const provided = PROFILE_KEY_NAMES.filter(
    (key) => (input as Record<string, unknown>)[key] !== undefined,
  );

  // The current nine rows under a row lock — the version check and the writes see one snapshot.
  const rows = await readStudioProfileForUpdate(tx, PROFILE_KEY_NAMES);
  let currentAggregate = 0;
  for (const key of PROFILE_KEY_NAMES) {
    const row = rows.get(key);
    if (row !== undefined) currentAggregate += row.version;
  }

  // Optimistic concurrency, across all nine rows at once (SM-12). A second device that saved ANY of
  // them since this form loaded moved the aggregate — refuse, and let 34d's dialog show both sides.
  if (input.expectedVersion !== currentAggregate) {
    const latest = await findLatestForEntity(tx, {
      entityType: 'Setting',
      entityId: STUDIO_PROFILE_ENTITY_ID,
    });
    throw new StaleVersionError({
      current: { value: currentValuesForDisplay(rows), version: currentAggregate },
      submitted: { value: submittedForDisplay(input, provided) },
      changedBy: latest === null ? 'another device' : 'you, on another device',
      changedAt: latest?.at ?? context.at,
    });
  }

  // Only the keys whose new value differs from what is stored (compared canonically — a legacy
  // value like a `+`-less WhatsApp number reads as a change when she fixes it, but re-submitting an
  // unchanged value is not a change). A patch that changes nothing is a no-op: refuse it rather than
  // spend a version or write a ledger row claiming a change (§2.3).
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const changedKeys: ProfileKey[] = [];
  for (const key of provided) {
    const newValue = (input as Record<string, unknown>)[key] ?? null;
    const raw = rows.get(key)?.value;
    if (jsonEqual(comparableCurrent(key, raw), newValue)) continue;
    changedKeys.push(key);
    before[key] = raw ?? null;
    after[key] = newValue;
  }

  if (changedKeys.length === 0) {
    throw new ActionRefusedError('PROFILE_UNCHANGED', PROFILE_UNCHANGED_MESSAGE);
  }

  // Write each changed row, bumping its version by one. Each write is `updatedBy = the acting
  // admin`. If the kernel's `AuditLog` write then fails, this whole transaction rolls back and not
  // one row changed (canon §6 rule 8).
  for (const key of changedKeys) {
    await upsertStudioProfileValue(tx, {
      key,
      valueJson: after[key] ?? null,
      updatedBy: context.actorId,
    });
  }

  // The new aggregate: each changed row's version rose by exactly one (existing v→v+1, new 0→1).
  const newAggregate = currentAggregate + changedKeys.length;

  // The full nine values as they now stand, for the form to re-baseline against after the save.
  const values: Record<string, unknown> = {};
  for (const key of PROFILE_KEY_NAMES) {
    values[key] = key in after ? after[key] : (comparableCurrent(key, rows.get(key)?.value) ?? null);
  }

  return {
    before,
    after,
    entity: { values: values as Record<ProfileKey, unknown>, version: newAggregate },
    entityId: STUDIO_PROFILE_ENTITY_ID,
  };
}

/**
 * The current stored value, canonicalised through the SAME registry schema the new value came from,
 * so change-detection compares like with like. A stored value the schema rejects (a legacy shape)
 * canonicalises to its raw self, so fixing it still reads as a change. An absent row is `null`.
 */
function comparableCurrent(key: ProfileKey, raw: unknown): unknown {
  if (raw === undefined || raw === null) return null;
  const parsed = PROFILE_KEY_BY_NAME[key].schema.safeParse(raw);
  return parsed.success ? parsed.data : raw;
}

/** The nine current values, canonicalised, for the STALE_VERSION dialog's "on the site now" side. */
function currentValuesForDisplay(
  rows: Map<string, { value: unknown; version: number }>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of PROFILE_KEY_NAMES) out[key] = comparableCurrent(key, rows.get(key)?.value);
  return out;
}

/** What she typed, for the STALE_VERSION dialog's "you typed" side — only the keys she sent. */
function submittedForDisplay(
  input: StudioProfileUpdateInput,
  provided: readonly ProfileKey[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of provided) out[key] = (input as Record<string, unknown>)[key] ?? null;
  return out;
}

/** Deep value equality via canonical JSON. Both sides are registry-schema outputs, so key order agrees. */
function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
