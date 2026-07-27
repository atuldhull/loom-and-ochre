import type { ActorMode, DegradedDependencies, DependencyName, SystemStates } from './modes';
import { DEGRADED_DEPENDENCY_UNKNOWN } from './modes';

/**
 * core/access/capabilities — the PRD §24.1.4 capability matrix, transcribed (phase 32a §2.3).
 *
 * `can(mode, capability, states, degraded)` answers exactly one question: **does this derived
 * mode hold this capability, in this system state?** It returns a boolean. It never throws, it
 * never reads a database, it has no clock and it has no `any`.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * THE TABLE, IN ONE SCREEN. ✅ = the mode holds it · blank = denied (default deny).
 *
 *                            CUS  CON  STU  S-ED  S-FF  S-SU │ MNT │ denied when DOWN
 *   catalogue.write                ✅   ✅                     │     │
 *   catalogue.publish              ✅   ✅   ✅                │     │
 *   catalogue.delete               ✅   ✅                     │     │
 *   catalogue.relist               ✅   ✅                     │     │
 *   price.write                    ✅   ✅                     │     │
 *   inventory.write                ✅   ✅                     │     │
 *   media.write                    ✅   ✅   ✅                │     │ cloudinary
 *   media.delete                   ✅   ✅                     │     │
 *   orders.write                   ✅   ✅         ✅          │     │
 *   orders.cancel                  ✅   ✅                     │     │
 *   payments.write                 ✅   ✅                     │     │ gateway
 *   payments.refund                ✅   ✅                     │     │
 *   commissions.write              ✅   ✅                     │     │
 *   reviews.write                  ✅   ✅   ✅          ✅    │     │
 *   enquiries.write          ✅    ✅   ✅               ✅    │     │
 *   content.write                  ✅   ✅                     │     │ sanity
 *   settings.write                 ✅                          │     │
 *   marketing.send                 ✅                          │     │
 *   security.write                 ✅                          │ ✅  │
 *   security.lock                  ✅                          │ ✅  │  G14 (X-24-01)
 *   security.unlock                ✅                          │ ✅  │  G15 (X-24-01)
 *
 *   VISITOR and GUEST hold NONE of the twenty-one. PREVIEW denies ALL twenty-one.
 *   So: may `OWNER_STUDIO` `catalogue.delete` during `MAINTENANCE`? **No** — the MNT column is
 *   blank on that row, and deny wins over any mode's grant (`FR-MODE-003`).
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 *
 * **What this file deliberately does NOT encode** (phase 32a §2.3, rule 4):
 * - **`G` (guarded)** — whether a call needs a typed confirmation and a fresh passkey step-up is
 *   a property of the `ActionDefinition` (32c) and of `core/authz`'s gate, not of the capability.
 *   `catalogue.delete` is `G` for `product.softDelete` and plain `✅` for `product.restore`; one
 *   capability, two guards. A boolean cannot carry that and must not pretend to.
 * - **`O` (own records only)** — the entity-ownership check, which is step 4 of `_context.md`
 *   §6.3's sentence and lives in 32c. `CUSTOMER` holding `enquiries.write` means "may reply in
 *   *their own* thread"; the scoping is enforced there, on `session.subjectId`.
 * - **`P` (propose only)** — a dormant staff concern (matrix D9, `STAFF_SUPPORT`). It is NOT
 *   built. A propose-only column is therefore transcribed as **denied**, because `can()` returns
 *   a boolean and the honest boolean for "may not do it, may only ask" is `false`.
 * - **The refusal codes.** The kernel (32c) maps a MAINTENANCE-caused denial to
 *   `MAINTENANCE_READ_ONLY` **for a fully-authenticated owner only**, and to the opaque
 *   `NOT_PERMITTED` for everyone else (`SEC-204`: the admin origin tells a stranger nothing).
 *   This file makes that mapping possible by keeping the MAINTENANCE ceiling a separate,
 *   inspectable field — it does not perform it.
 */

/**
 * The closed set of capabilities. **Exactly twenty-one** — the nineteen §24.2.3 prints, plus the
 * two the kill switch ratifies (`security.lock`/`security.unlock`, X-24-01) — these are the grouping keys §24.2.3
 * prints against the action registry, and a `Capability` that is not in this union does not
 * exist (`FR-MODE-001`: "if an action is not here, it does not exist; if it does not exist, it
 * is denied in every mode").
 */
export type Capability =
  | 'catalogue.write'
  | 'catalogue.publish'
  | 'catalogue.delete'
  | 'catalogue.relist'
  | 'price.write'
  | 'inventory.write'
  | 'media.write'
  | 'media.delete'
  | 'orders.write'
  | 'orders.cancel'
  | 'payments.write'
  | 'payments.refund'
  | 'commissions.write'
  | 'reviews.write'
  | 'enquiries.write'
  | 'content.write'
  | 'settings.write'
  | 'marketing.send'
  | 'security.write'
  // Phase 33f (X-24-01) — the KILL SWITCH's two capabilities, ratified by the phase-33f prompt
  // (§24.7.5 proposes them; that prompt is their ratification). NEW members, NOT `security.write`:
  // `lock` is one ungated tap (SEC-243, asymmetric friction), `unlock` is guarded (SEC-244).
  | 'security.lock'
  | 'security.unlock';

/**
 * One transcribed row of the matrix.
 *
 * `modes` is an ALLOW-LIST, and that is the default-deny property in one word: a mode that is
 * not named here does not hold this capability, and there is no fallback branch that could
 * accidentally say otherwise.
 */
type CapabilityRule = {
  /** The modes that hold this capability when nothing unusual is happening. */
  readonly modes: readonly ActorMode[];
  /**
   * `MNT`. `false` for eighteen of the twenty-one (the three security capabilities are `true`) —
   * §24.1.3 MAINTENANCE: *"Read-only for everyone,
   * **including the owner**"* (E-7: "a read-only window that is not read-only for the owner is
   * not a window").
   */
  readonly allowedInMaintenance: boolean;
  /**
   * `DEG`. `null` = this capability does not depend on any vendor and survives a degraded
   * system; a name = it is denied exactly when THAT dependency is down (canon §13.9).
   */
  readonly dependsOn: DependencyName | null;
  /** The §24.1.4 rows ANDed to produce this line. Kept so a stranger can check the transcription. */
  readonly rows: string;
};

/**
 * THE MATRIX. One line per capability, transcribed by ANDing the §24.1.4 rows of every §24.2.3
 * action that carries it. **Where two actions sharing a capability disagree on a column, DENY
 * WINS** (phase 32a §2.3 rule 1) — every such collision is marked below.
 *
 * A literal table, on purpose. `_context.md` §10: a stranger reading this at 11pm because a
 * payment failed needs to see the answer, not derive it.
 */
const MATRIX: Record<Capability, CapabilityRule> = {
  // ── Catalogue ──────────────────────────────────────────────────────────────────────────────
  /**
   * `product.create` · `product.updateText` · `product.updateAvailability` · `collection.*` ·
   * `tag.assign` · `redirect.create`, plus the Product-level edits those actions carry.
   *
   * DENY-WINS COLLISION — `STAFF_EDITOR`: B1/B2/B4/B6/B7/B19 grant `S-ED` ✅, but **B13**
   * (availability), **B17** (lead time / release date), **B18** (customs) and **B20** (redirect)
   * are `S-ED` ⛔. One capability cannot be half-granted, so `STAFF_EDITOR` does not hold
   * `catalogue.write`. Splitting the capability is a §24.2.3 change, not a builder's call.
   */
  'catalogue.write': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'B1, B2, B4, B6, B7, B13, B17, B18, B19, B20',
  },

  /** `product.publish` / `.unpublish` / `.schedule` / `.archive`. B8 alone; no collision. */
  'catalogue.publish': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_EDITOR'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'B8',
  },

  /**
   * `product.softDelete` (B9, `G` in CON/STU/DEG) and `product.restore` (B11, plain ✅ in
   * CON/STU/DEG). Both ⛔ in MNT. Whether a given call is *guarded* is 32c's business; the
   * capability is held in CON, STU and under DEGRADED.
   */
  'catalogue.delete': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'B9, B11',
  },

  /** `product.relistSold` — `SOLD_ARCHIVED → ONE_OF_A_KIND`, reason mandatory. B14 alone. */
  'catalogue.relist': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'B14',
  },

  // ── Money ──────────────────────────────────────────────────────────────────────────────────
  /**
   * `product.updatePrice`. D1 alone — and D1 is `G` everywhere it is not ⛔, which is why
   * `price.write` looks identical in shape to `catalogue.write`: the guard is what differs, and
   * the guard is not here (§24.4.4, NN-12; D2 "set a price ≤ 0" is an unconditional refusal in
   * every mode, not a capability anything can hold).
   */
  'price.write': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'D1',
  },

  /**
   * `product.updateInventory` (B15) · `capacity.set` (B16) · `piece.markSoldOutside` (B21) ·
   * `piece.hold`. Not vendor-bound: canon §13.9 degrades Redis to a Postgres row lock — slower,
   * still correct — so a degraded system still decrements stock rather than guessing.
   */
  'inventory.write': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'B15, B16, B21',
  },

  // ── Media ──────────────────────────────────────────────────────────────────────────────────
  /**
   * `media.upload` / `.reorder` / `.replace` / `.crop` / `.setAlt` / `.setRole` — C1, C2, C3, C4,
   * C6, C8, C9.
   *
   * DENY-WINS COLLISION — `CUSTOMER`: **C1** grants `CUS` ✅ **O** (review and return photos
   * only), but C2/C3/C4/C6/C8/C9 are `CUS` ⛔. Customer photo upload is therefore NOT
   * `media.write`; it needs its own capability, which §24.2.3 does not print. Flagged.
   *
   * DENY-WINS COLLISION — `DEGRADED`: C1/C3/C4/C9 are ⛔ when Cloudinary is down; C2/C6/C8 stay
   * ✅ ("our row, not their bytes"). The capability follows the stricter half, so alt-text
   * editing during a Cloudinary outage needs its own capability too. Flagged.
   */
  'media.write': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_EDITOR'],
    allowedInMaintenance: false,
    dependsOn: 'cloudinary',
    rows: 'C1, C2, C3, C4, C6, C8, C9',
  },

  /**
   * `media.softDelete` (C5) and removing a customer's review photo (C10). Not Cloudinary-bound:
   * a soft delete sets `deletedAt` on OUR row and needs nobody's bytes.
   *
   * DENY-WINS COLLISION — `STAFF_SUPPORT`: C10 grants `S-SU` **G**; C5 is `S-SU` ⛔.
   */
  'media.delete': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'C5, C10',
  },

  // ── Orders and fulfilment ──────────────────────────────────────────────────────────────────
  /**
   * `order.transition` · `order.hold` · `order.release` and the fulfilment actions that share
   * the capability — E1, E3, E5, E6, E7, E8, E9.
   *
   * DENY-WINS COLLISION — `STAFF_SUPPORT`: E3 and E7 grant `S-SU` ✅; E1, E5, E6, E8 and E9 are
   * `S-SU` ⛔.
   */
  'orders.write': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_FULFILMENT'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'E1, E3, E5, E6, E7, E8, E9',
  },

  /** `order.cancel` — E4, `G` wherever it is not ⛔. Terminal, alerted, never undone. */
  'orders.cancel': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'E4',
  },

  /**
   * `payment.capture` / `payment.void` — D7, D8, both "gateway-dependent" under `DEG`. You cannot
   * capture through a gateway that is not answering, and §24.1.3 forbids failing open.
   */
  'payments.write': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: 'gateway',
    rows: 'D7, D8',
  },

  /**
   * `payment.refund` — D9. **Deliberately NOT gateway-dependent:** D9's `DEG` column reads
   * "**G** (queued if the gateway is down)". A refund that is refused because a vendor is down is
   * a refund that never happens; canon DM-11 makes it idempotent and keyed precisely so it can be
   * queued and retried. Denying the capability here would be the wrong kind of safe.
   *
   * DENY-WINS COLLISION — `STAFF_SUPPORT`: D9 gives `S-SU` **P** (propose only). `P` is not
   * built (phase 32a §2.3 rule 4), so it transcribes as denied.
   */
  'payments.refund': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'D9',
  },

  /** `commission.quote` / `.decline` / `.sendInvoice` — E10, E11. No collision. */
  'commissions.write': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'E10, E11',
  },

  /**
   * `review.reply` / `review.moderate` — F7, F8. Both grant `S-ED` and `S-SU`, so both keep it.
   * F9 (reject *because* the rating is low), F10 (edit a customer's words) and F11 (delete a
   * review) are ⛔ in every mode forever (`FR-MODE-005`, NN-10) — they are refusals, not
   * capabilities, and nothing here can turn them on.
   */
  'reviews.write': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_EDITOR', 'STAFF_SUPPORT'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'F7, F8',
  },

  /**
   * `enquiry.reply` — F12. The one capability a `CUSTOMER` holds: `CUS` ✅ **O**,
   * their own thread only, and the ownership half is 32c's check on `session.subjectId`.
   */
  'enquiries.write': {
    modes: ['CUSTOMER', 'OWNER_CONSOLE', 'OWNER_STUDIO', 'STAFF_SUPPORT'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'F12',
  },

  /**
   * `content.updateBlock` / `.reorderModules` / `.updateNav` / `.updatePolicyPage` — F1…F6, every
   * one of them "⛔ if Sanity down" (canon §13.9: last-good cached editorial is served and
   * content editing is disabled; **commerce editing still works**, which is exactly why `DEGRADED`
   * had to be per-dependency).
   *
   * DENY-WINS COLLISION — `STAFF_EDITOR`: F1…F5 grant `S-ED` ✅; **F6** (edit the navigation) is
   * `S-ED` ⛔.
   */
  'content.write': {
    modes: ['OWNER_CONSOLE', 'OWNER_STUDIO'],
    allowedInMaintenance: false,
    dependsOn: 'sanity',
    rows: 'F1, F2, F3, F4, F5, F6',
  },

  /**
   * `setting.update` — D11, **Console only (SM-11)**: putting a policy change on a live-site
   * overlay is how a mis-tap becomes a policy change.
   *
   * NOT `maintenance.toggle`. See `UNMAPPED_ACTIONS` below — mapping it here would make
   * `settings.write` ⛔ under MAINTENANCE (D11's MNT column) and the owner could never turn
   * maintenance back OFF, which E-7 requires to be one tap.
   */
  'settings.write': {
    modes: ['OWNER_CONSOLE'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'D11',
  },

  /**
   * `broadcast.send` — F13, Console only, `G` ("an email cannot be un-sent"). Not vendor-bound in
   * the matrix: F13's `DEG` column is a plain ✅.
   */
  'marketing.send': {
    modes: ['OWNER_CONSOLE'],
    allowedInMaintenance: false,
    dependsOn: null,
    rows: 'F13',
  },

  /**
   * `admin.addPasskey` / `.revokePasskey` / `.regenRecoveryCodes` (G7, G8) and
   * `admin.revokeSession` / `.revokeAllSessions` (G12). Console only (SM-11, and 05 §10.3.4).
   *
   * **The one capability allowed under MAINTENANCE**, and it has to be: §24.1.3 lists "revoke a
   * session" among the three mutations a maintenance window still permits, and G7/G8/G12 all read
   * `MNT` ✅. Locking the owner out of her own security page during a read-only window would make
   * maintenance mode a lockout, which its own dossier calls its single most important property.
   *
   * DENY-WINS COLLISION — `OWNER_STUDIO`: G12 grants `STU` ✅ (revoke-all only, the panic button);
   * G7 and G8 are `STU` ⛔ Console-only. Deny wins, and SM-11's "Cannot" list agrees.
   * DENY-WINS COLLISION — `CUSTOMER` and the three staff modes: G7 and G12 grant them own-record
   * access; G8 (recovery codes) is ⛔ for all of them.
   */
  'security.write': {
    modes: ['OWNER_CONSOLE'],
    allowedInMaintenance: true,
    dependsOn: null,
    rows: 'G7, G8, G12',
  },

  /**
   * Phase 33f (X-24-01) — **`admin.lockStudio`, G14.** Console only (SM-11: Studio's set is a
   * strict subset, and Studio never locks). `allowedInMaintenance: true` — the panic button must
   * work in every state, exactly as `security.write` does; a lock you cannot reach is not a lock.
   * The one-tap / no-step-up asymmetry (`SEC-243`) is the ACTION's shape, not the capability's —
   * `lockStudio` carries no `stepUpClass`, so the gate demands no fresh passkey.
   */
  'security.lock': {
    modes: ['OWNER_CONSOLE'],
    allowedInMaintenance: true,
    dependsOn: null,
    rows: 'G14 (X-24-01)',
  },

  /**
   * Phase 33f (X-24-01) — **`admin.unlockStudio`, G15.** Console only. `allowedInMaintenance: true`
   * for the same reason: the door back in must never be closed by another system state. The
   * guarding (typed `UNLOCK` + passkey step-up + 5-minute cool-down, `SEC-244`) lives on the
   * ACTION and in the kernel, not here — the capability only answers "may this mode, at all?".
   */
  'security.unlock': {
    modes: ['OWNER_CONSOLE'],
    allowedInMaintenance: true,
    dependsOn: null,
    rows: 'G15 (X-24-01)',
  },
};

/** Every `Capability`, for exhaustive iteration in tests and in 32c's registry checks. */
export const CAPABILITIES: readonly Capability[] = Object.keys(MATRIX) as Capability[];

/**
 * §24.1.4 rows that carry a real action but whose capability §24.2.3 does not print. They are
 * recorded here — as data, not as a grant — so the gap is visible rather than quietly invented.
 * **Every one of them is denied today** (`FR-MODE-001`), and closing the gap is a §24.2.3 /
 * 05 §10.3 change signed off by the Lead PM, never a builder's call.
 */
export const UNMAPPED_ACTIONS: readonly string[] = [
  'product.updateSlug (B3) — G in CON, ⛔ in STU; folding it into catalogue.write would deny Studio every catalogue edit',
  'product.updateCurrency (D3) — G in CON, ⛔ in STU; same shape as B3 against price.write',
  'costFloor.set (D4)',
  'coupon.create/update/deactivate (D5)',
  'giftcard.issue (D6) — blocked on OQ-14',
  'waitlist.notify (F14) — ✅ in STU; folding it into marketing.send would deny Studio it',
  'customer.export / customer.erase / the DSAR job (G5, G6)',
  'audit.undo (G3) — §24.2.3 says its capability is "derived from the undone action"',
  'maintenance.toggle (G13) — ✅ in MNT; folding it into settings.write would make maintenance un-exitable',
  // G14/G15 (admin.lockStudio / admin.unlockStudio) are NO LONGER unmapped — phase 33f built them
  // as security.lock / security.unlock, ratified by that prompt (X-24-01). They are in the MATRIX above.
  'enterStudio / viewAsVisitor / preview (G16, G17, G18)',
  'question.answerAndPublish / question.decline (05 §10.3.3) — no §24.1.4 row exists (§10.14 G-14)',
];

/**
 * **Does `mode` hold `capability`, in these system states?**
 *
 * The effective set is the INTERSECTION of the actor mode's grants and every active system
 * state's ceiling, and **deny wins** (`FR-MODE-003`). Default deny: an unlisted pair is `false`,
 * and there is no permissive fallback branch anywhere below.
 *
 * @param states  `[]` means "nothing unusual is happening". `MAINTENANCE` and `DEGRADED` compose.
 * @param degraded Which dependency is down. Only consulted when `DEGRADED` is in `states`.
 *   Defaults to `DEGRADED_DEPENDENCY_UNKNOWN` — "degraded, dependency unnamed" denies every
 *   vendor-bound capability, because §24.1.3 forbids failing open on an authorisation check.
 */
export function can(
  mode: ActorMode,
  capability: Capability,
  states: SystemStates,
  degraded: DegradedDependencies = DEGRADED_DEPENDENCY_UNKNOWN,
): boolean {
  // A forged `capability` string is the threat model, not a hypothetical (`SEC-ADM-20`: a server
  // action is a public HTTP endpoint and its payload is forged). An id that is not in the closed
  // union does not exist, and a capability that does not exist is denied in every mode
  // (`FR-MODE-001`). This is a DENY fallback, which is the opposite of a permissive one.
  const rule: CapabilityRule | undefined = MATRIX[capability];
  if (rule === undefined) {
    return false;
  }

  // 1. The actor mode. An allow-list, so a mode that is not named holds nothing.
  if (!rule.modes.includes(mode)) {
    return false;
  }

  // 2. PREVIEW. Every one of the nineteen reads ⛔ in the PRV column of §24.1.4 — preview is a
  //    render state for looking at unpublished work, not a place from which to write.
  if (states.includes('PREVIEW')) {
    return false;
  }

  // 3. MAINTENANCE, for everyone, "including the owner" (E-7).
  if (states.includes('MAINTENANCE') && !rule.allowedInMaintenance) {
    return false;
  }

  // 4. DEGRADED, PER DEPENDENCY. Cloudinary being down denies `media.write` and leaves
  //    `catalogue.write` alone — the health of one vendor never denies a capability that does not
  //    depend on it.
  if (states.includes('DEGRADED') && rule.dependsOn !== null && degraded[rule.dependsOn] === true) {
    return false;
  }

  return true;
}
