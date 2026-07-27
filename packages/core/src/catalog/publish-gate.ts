import { storyWordCount } from './featured-score';
import { UNDER_3_CARE_TAG } from './toy-safety';
import { validateAltText, type AltTextRejection } from '../media/alt-text';
import type { AvailabilityType, MediaRole, TagType } from './types';

/**
 * core/catalog/publish-gate — THE single source of truth for "can this Product be published?"
 * (phase 35c §2.1; PRD §5.2.8 ADM-060, ADM-003, ADM-058, §6.10.2). Pure, synchronous, no I/O,
 * framework-free — no React, no Next, no ORM type, no `any`, no clock. The caller loads the
 * state and hands it in; this function only judges it.
 *
 * `evaluatePublishGate(input)` returns EVERY reason the Product cannot be published, in ONE
 * response (ADM-003) — never the first. `[]` means publishable. `product.publish` refuses on its
 * output, 35f's checklist renders it, and 35d's scheduled-publish job re-runs it at fire time —
 * one gate, three readers, no second implementation.
 *
 * **The codes are an API.** Each is a stable `SCREAMING_SNAKE` string; 35f's `Fix this` links and
 * 35d's job read the SET of codes, so they must not drift. Every message is plain English in
 * Aarti's voice, one per failure, naming the offending field or photograph — never "validation
 * failed".
 *
 * **An ABSENT `ProductToySafety` row (input `toySafety === null`) makes every toy condition
 * (9, 13, 14, 15) FAIL — never fabricate a default.** Row absence and a NULL both mean "not
 * recorded".
 *
 * **Conditions 14 and 15 are stricter than ADM-060's letter — they are THIS phase's additions**
 * (a toy with loose parts must state an age; a toy may not publish without a recorded OQ-15
 * certification decision). Flagged as such in the phase report.
 */

/** One reason a Product cannot be published. `mediaId` is set on every per-photograph failure. */
export type GateFailure = {
  /** Stable SCREAMING_SNAKE. Tests assert on the SET of these — do not let them drift. */
  readonly code: string;
  /** Plain English, Aarti's voice, naming the offending field/photograph. */
  readonly message: string;
  /** What 35f's `Fix this` link focuses. */
  readonly fieldPath: string;
  /** Set on every per-`Media` failure (the offending photograph). */
  readonly mediaId?: string;
};

/** One `Media` row, as the gate reads it (a projection of the DB row — never the ORM row). */
export type GateMedia = {
  readonly id: string;
  readonly role: MediaRole;
  readonly altText: string;
  /** Stored on the row; fed to `validateAltText`. */
  readonly cloudinaryPublicId: string | null;
  /** NULL on every seeded/pre-existing row — a NULL SKIPS only the filename rule (35a/35b). */
  readonly originalFilename: string | null;
  /** 1-based position within the gallery, for "Photo 3" phrasing. */
  readonly position: number;
};

/** One assigned Tag, typed from the closed vocabulary (`type:value`). */
export type GateTag = {
  readonly type: TagType;
  readonly slug: string;
};

/**
 * The `ProductToySafety` facts, as the gate reads them. `null` at the input level means the row
 * is ABSENT (not recorded) — see the module header. A present row may still carry NULL fields,
 * which also mean "not recorded".
 */
export type GateToySafety = {
  readonly ageSuitabilityMonths: number | null;
  readonly hasLoosePartsDeclaration: boolean;
  readonly fillMaterial: string | null;
  readonly eyeType: string | null;
  readonly notUnder3DeclinedReason: string | null;
  /** OQ-15 — `CERTIFIED` | `NOT_CERTIFIED_INDIA_ONLY`, or NULL when undecided. */
  readonly certificationDecision: string | null;
};

/** The default `ProductVariant`'s publish-relevant facts. */
export type GateDefaultVariant = {
  readonly weightGrams: number | null;
  readonly dimensionsMm: { readonly w: number; readonly h: number; readonly d: number } | null;
  /** The INR `VariantPrice.priceMinor` on the default variant, or NULL when unpriced. */
  readonly inrPriceMinor: bigint | null;
};

/** Everything the gate needs, and nothing else. Assembled by `loadPublishGateInput` (35c repo). */
export type PublishGateInput = {
  readonly title: string;
  readonly descriptionHtml: string | null;
  readonly storyHtml: string | null;
  readonly availabilityType: AvailabilityType;
  /** The Product's leaf Category depth (1 | 2). Condition 3 wants exactly a leaf (depth 2). */
  readonly categoryDepth: number;
  /** Whether the leaf Category sits under the reserved `toys` L1 (AMENDMENT-02: dormant today). */
  readonly isToysLeaf: boolean;
  // The six customs fields (35a relaxed them to NULL-able; required before PUBLISH — ADM-058).
  readonly hsCode: string | null;
  readonly countryOfOrigin: string | null;
  readonly materialsDeclaration: string | null;
  readonly isHandmadeDeclaration: boolean | null;
  readonly netWeightGrams: number | null;
  readonly customsValueUsdMinor: bigint | null;
  readonly defaultVariant: GateDefaultVariant | null;
  // Availability-specific inputs (condition 6). Quantity/capacity/releaseDate editing is phase 36.
  readonly leadTimeDays: number | null;
  readonly capacitySlotsPerMonth: number | null;
  readonly releaseDate: string | null;
  readonly quantity: number | null;
  /** ONE_OF_A_KIND: does a `Piece` with a `pieceCode` hang off the default variant? */
  readonly hasPieceWithCode: boolean;
  readonly tags: readonly GateTag[];
  readonly media: readonly GateMedia[];
  /** Count of `MediaUpload` rows still `PENDING` | `UPLOADING` | `FAILED` (condition 12). */
  readonly pendingMediaUploadCount: number;
  /** `null` ⇒ the row is ABSENT (not recorded); toy conditions 9/13/14/15 then FAIL. */
  readonly toySafety: GateToySafety | null;
};

/**
 * ADM-060.10 — each of description and story must reach this many words.
 *
 * Exported as the SINGLE source of the floor: 35f's CopyPanel imports this to show a live
 * word count "against the floor" WITHOUT re-planting the number in the console app (criterion 3 —
 * the rule lives here and nowhere else). The console never writes the literal; it reads this.
 */
export const MIN_PUBLISH_WORDS = 40;
const MIN_WORDS = MIN_PUBLISH_WORDS;

/** The default variant's weight must be a real, positive figure (condition 8). */
function hasRealWeight(grams: number | null): boolean {
  return grams !== null && grams > 0;
}

/** Dimensions are "present" only when all three sides are real, positive figures (condition 8). */
function hasRealDimensions(
  d: { readonly w: number; readonly h: number; readonly d: number } | null,
): boolean {
  return d !== null && d.w > 0 && d.h > 0 && d.d > 0;
}

/** A trimmed string is "present" only when it has non-whitespace content. */
function isPresent(value: string | null): boolean {
  return value !== null && value.trim().length > 0;
}

/** Lorem-ipsum / TBD placeholder text is never publishable copy (ADM-060.10). */
function hasPlaceholderText(html: string): boolean {
  const text = html.replace(/<[^>]*>/g, ' ').toLowerCase();
  return text.includes('lorem') || /\btbd\b/.test(text);
}

/** The plain-voice sentence for each alt-text rejection, naming the photograph by position. */
function altTextMessage(rejection: AltTextRejection, photoNumber: number): string {
  switch (rejection) {
    case 'EMPTY':
      return `Photo ${photoNumber} has no description. Someone who cannot see it needs to know what is in it.`;
    case 'TOO_SHORT':
      return `Photo ${photoNumber}'s description is too short to be useful. Say what is actually in the picture.`;
    case 'EQUALS_TITLE':
      return `Photo ${photoNumber}'s description just repeats the title. Describe what the photograph shows.`;
    case 'EQUALS_FILENAME':
      return `Photo ${photoNumber}'s description is the file name. Describe what is in the picture instead.`;
    case 'PLACEHOLDER_WORD':
    case 'PLACEHOLDER_PREFIX':
      return `Photo ${photoNumber}'s description is a placeholder. Say what is actually in the picture.`;
  }
}

/**
 * Evaluate the publish gate. Returns EVERY unmet condition at once (ADM-003); `[]` is publishable.
 */
export function evaluatePublishGate(input: PublishGateInput): GateFailure[] {
  const failures: GateFailure[] = [];

  // ── 1. At least one HERO photograph (ADM-060.1) ─────────────────────────────────────────────
  if (!input.media.some((m) => m.role === 'HERO')) {
    failures.push({
      code: 'MISSING_HERO_IMAGE',
      message:
        'There is no main photograph yet. Every piece needs one lead image before it can go live.',
      fieldPath: 'media',
    });
  }

  // ── 2. Every Media row passes validateAltText (ADM-060.2, NN-03) ────────────────────────────
  input.media.forEach((m, index) => {
    const rejection = validateAltText(m.altText, {
      productTitle: input.title,
      originalFilename: m.originalFilename,
      cloudinaryPublicId: m.cloudinaryPublicId,
    });
    if (rejection !== null) {
      failures.push({
        code: 'MEDIA_ALT_TEXT',
        message: altTextMessage(rejection, index + 1),
        fieldPath: `media.${m.id}.altText`,
        mediaId: m.id,
      });
    }
  });

  // ── 3. Exactly one LEAF Category (ADM-060.3) ────────────────────────────────────────────────
  // A Product always references exactly one Category; the gate confirms it is a leaf (depth 2).
  if (input.categoryDepth !== 2) {
    failures.push({
      code: 'MISSING_LEAF_CATEGORY',
      message:
        'This piece is not filed under a specific category yet. Choose the exact shelf it belongs on.',
      fieldPath: 'categoryId',
    });
  }

  // ── 4. The required Tag set (ADM-060.4) ─────────────────────────────────────────────────────
  const countOfType = (type: TagType): number => input.tags.filter((t) => t.type === type).length;
  if (countOfType('material') < 1) {
    failures.push({
      code: 'MISSING_MATERIAL_TAG',
      message: 'Say what this is made of — add at least one material.',
      fieldPath: 'tags.material',
    });
  }
  if (countOfType('technique') < 1) {
    failures.push({
      code: 'MISSING_TECHNIQUE_TAG',
      message: 'Say how it was made — add at least one technique.',
      fieldPath: 'tags.technique',
    });
  }
  const colourCount = countOfType('colour-family');
  if (colourCount < 1 || colourCount > 3) {
    failures.push({
      code: 'COLOUR_FAMILY_TAG_COUNT',
      message: 'Choose between one and three colour families — the ones a buyer would actually see.',
      fieldPath: 'tags.colour-family',
    });
  }
  if (countOfType('size-class') !== 1) {
    failures.push({
      code: 'SIZE_CLASS_TAG_COUNT',
      message: 'Choose exactly one size class so it sorts and filters correctly.',
      fieldPath: 'tags.size-class',
    });
  }

  // ── 5. An INR price on the default variant (ADM-060.5, NN-12) ───────────────────────────────
  const inr = input.defaultVariant?.inrPriceMinor ?? null;
  if (inr === null || inr <= 0n) {
    failures.push({
      code: 'MISSING_INR_PRICE',
      message: 'There is no rupee price yet. Set what this sells for in India before it goes live.',
      fieldPath: 'price.INR',
    });
  }

  // ── 6. Availability-specific requirements (ADM-060.6) ───────────────────────────────────────
  // The quantity / capacity / lead-time / release-date EDITORS are phase 36's panel; where a type
  // needs one of those and it is not yet set, the refusal says so honestly (it is not a defect).
  switch (input.availabilityType) {
    case 'ONE_OF_A_KIND':
      if (!input.hasPieceWithCode) {
        failures.push({
          code: 'MISSING_PIECE',
          message:
            'This one-of-a-kind piece has no piece record yet, so it has no certificate identity.',
          fieldPath: 'piece',
        });
      }
      break;
    case 'LIMITED_STOCK':
      if (input.quantity === null || input.quantity < 1) {
        failures.push({
          code: 'INSUFFICIENT_STOCK',
          message:
            'This small-batch piece has no stock count yet. The stock panel is still being built — ' +
            'you will be able to set how many exist there.',
          fieldPath: 'quantity',
        });
      }
      break;
    case 'MADE_TO_ORDER':
      if (
        input.leadTimeDays === null ||
        input.leadTimeDays < 7 ||
        input.leadTimeDays > 45 ||
        input.capacitySlotsPerMonth === null
      ) {
        failures.push({
          code: 'MADE_TO_ORDER_FIELDS_MISSING',
          message:
            'This made-to-order piece needs a monthly capacity and a 7-to-45-day turnaround. ' +
            'That panel is still being built — you will be able to fill it in soon.',
          fieldPath: 'availability.madeToOrder',
        });
      }
      break;
    case 'PRE_ORDER':
      if (!isPresent(input.releaseDate)) {
        failures.push({
          code: 'PRE_ORDER_RELEASE_DATE_MISSING',
          message:
            'This pre-order has no release date yet. The pre-order panel is still being built — ' +
            'you will be able to set the date there.',
          fieldPath: 'availability.releaseDate',
        });
      }
      break;
    case 'SOLD_ARCHIVED':
      // A sold-and-archived piece is not a publish target; nothing to require here.
      break;
  }

  // ── 7. All six customs fields present (ADM-060.7, ADM-058) ──────────────────────────────────
  if (!isPresent(input.hsCode)) {
    failures.push({
      code: 'MISSING_HS_CODE',
      message: 'There is no HS code. Customs will not clear the parcel without it.',
      fieldPath: 'hsCode',
    });
  }
  if (!isPresent(input.countryOfOrigin)) {
    failures.push({
      code: 'MISSING_COUNTRY_OF_ORIGIN',
      message: 'There is no country of origin. Every parcel that crosses a border needs one.',
      fieldPath: 'countryOfOrigin',
    });
  }
  if (!isPresent(input.materialsDeclaration)) {
    failures.push({
      code: 'MISSING_MATERIALS_DECLARATION',
      message: 'There is no materials declaration. Customs and buyers both need to know what it is.',
      fieldPath: 'materialsDeclaration',
    });
  }
  if (input.isHandmadeDeclaration === null) {
    failures.push({
      code: 'MISSING_HANDMADE_DECLARATION',
      message: 'Say whether this is handmade — customs treats handmade goods differently.',
      fieldPath: 'isHandmadeDeclaration',
    });
  }
  if (input.netWeightGrams === null || input.netWeightGrams <= 0) {
    failures.push({
      code: 'MISSING_NET_WEIGHT',
      message: 'There is no net weight. Shipping and customs both need a real figure in grams.',
      fieldPath: 'netWeightGrams',
    });
  }
  if (input.customsValueUsdMinor === null || input.customsValueUsdMinor <= 0n) {
    failures.push({
      code: 'MISSING_CUSTOMS_VALUE',
      message: 'There is no customs value. Declare what this is worth in US dollars for the border.',
      fieldPath: 'customsValueUsdMinor',
    });
  }

  // ── 8. Weight and dimensions on the default variant (ADM-060.8) ─────────────────────────────
  if (!hasRealWeight(input.defaultVariant?.weightGrams ?? null)) {
    failures.push({
      code: 'MISSING_VARIANT_WEIGHT',
      message: 'The piece has no weight yet. A shipping quote needs it, so add the weight in grams.',
      fieldPath: 'variant.weightGrams',
    });
  }
  if (!hasRealDimensions(input.defaultVariant?.dimensionsMm ?? null)) {
    failures.push({
      code: 'MISSING_VARIANT_DIMENSIONS',
      message: 'The piece has no measurements yet. Add its width, height and depth in millimetres.',
      fieldPath: 'variant.dimensionsMm',
    });
  }

  // ── 10. Description and story ≥ 40 words each, no placeholder (ADM-060.10) ───────────────────
  // (Numbered 10 in the table; evaluated here so the toy block below reads as one unit.)
  const descriptionHtml = input.descriptionHtml;
  if (descriptionHtml === null || storyWordCount(descriptionHtml) < MIN_WORDS) {
    failures.push({
      code: 'DESCRIPTION_TOO_SHORT',
      message: `The description is too short. Write at least ${MIN_WORDS} words about what this is.`,
      fieldPath: 'descriptionHtml',
    });
  } else if (hasPlaceholderText(descriptionHtml)) {
    failures.push({
      code: 'DESCRIPTION_HAS_PLACEHOLDER',
      message: 'The description still has placeholder text in it. Replace it with the real words.',
      fieldPath: 'descriptionHtml',
    });
  }
  const storyHtml = input.storyHtml;
  if (storyHtml === null || storyWordCount(storyHtml) < MIN_WORDS) {
    failures.push({
      code: 'STORY_TOO_SHORT',
      message: `The maker story is too short. Write at least ${MIN_WORDS} words about how it was made.`,
      fieldPath: 'storyHtml',
    });
  } else if (hasPlaceholderText(storyHtml)) {
    failures.push({
      code: 'STORY_HAS_PLACEHOLDER',
      message: 'The maker story still has placeholder text in it. Replace it with the real words.',
      fieldPath: 'storyHtml',
    });
  }

  // ── 11. Baseline media set: TEXTURE_MACRO + one of {IN_ROOM_AT_SCALE, IN_HAND_ON_BODY} ───────
  if (!input.media.some((m) => m.role === 'TEXTURE_MACRO')) {
    failures.push({
      code: 'MISSING_TEXTURE_MACRO',
      message:
        'There is no close-up of the texture. A buyer needs to see the surface up close before they trust it.',
      fieldPath: 'media.TEXTURE_MACRO',
    });
  }
  if (
    !input.media.some((m) => m.role === 'IN_ROOM_AT_SCALE' || m.role === 'IN_HAND_ON_BODY')
  ) {
    failures.push({
      code: 'MISSING_SCALE_OR_BODY_SHOT',
      message:
        'There is no photo showing scale. Add one of it in a room or held in the hand, so its real size is clear.',
      fieldPath: 'media.scale',
    });
  }

  // ── 12. No MediaUpload left PENDING | UPLOADING | FAILED (this phase) ────────────────────────
  if (input.pendingMediaUploadCount > 0) {
    failures.push({
      code: 'MEDIA_UPLOAD_INCOMPLETE',
      message:
        'Some photographs are still uploading or did not finish. Wait for them, or remove the ones that failed.',
      fieldPath: 'mediaUploads',
    });
  }

  // ── 9, 13, 14, 15. The toy-safety conditions (§6.10.2 + this phase's 14/15) ──────────────────
  if (input.isToysLeaf) {
    evaluateToyConditions(input, failures);
  }

  return failures;
}

/**
 * Conditions 9, 13, 14 and 15 for a `toys`-leaf Product. An ABSENT row (`toySafety === null`)
 * fails all four — the child-safety facts are "not recorded", never defaulted.
 *
 * The under-3 declaration (9) and the age-or-care sub-rule of 13 also read the assigned Tags;
 * the `IN_HAND_ON_BODY` sub-rule of 13 reads the Media. Those are checked regardless of whether
 * the toy-safety row exists.
 */
function evaluateToyConditions(input: PublishGateInput, failures: GateFailure[]): void {
  const toy = input.toySafety;
  // The care-tag slug has exactly ONE home (`toy-safety.ts`); compare the full `type:value` against
  // its constant rather than re-planting the literal here (kept honest by `under-3.test.ts`).
  const hasCareTag = input.tags.some((t) => `${t.type}:${t.slug}` === UNDER_3_CARE_TAG);
  const hasHandShot = input.media.some((m) => m.role === 'IN_HAND_ON_BODY');

  // ── 9. The under-3 declaration: the care tag OR a non-empty declined reason ──────────────────
  const hasDeclinedReason = toy !== null && isPresent(toy.notUnder3DeclinedReason);
  if (!hasCareTag && !hasDeclinedReason) {
    failures.push({
      code: 'TOY_UNDER_3_DECISION_MISSING',
      message:
        'Decide the under-three question for this toy: either mark it not suitable under three, or write why that warning does not apply.',
      fieldPath: 'toySafety.notUnder3',
    });
  }

  // ── 13. The toys-leaf baseline: loose-parts, fill, eye, hand shot, and age-or-care ───────────
  if (toy === null || toy.hasLoosePartsDeclaration !== true) {
    // `hasLoosePartsDeclaration` is a boolean on the row; a false value is a real "no loose parts"
    // answer and passes, so only an ABSENT row fails this sub-rule.
    if (toy === null) {
      failures.push({
        code: 'TOY_LOOSE_PARTS_DECLARATION_MISSING',
        message:
          'Record whether this toy has loose or small parts. It is the first thing a parent needs to know.',
        fieldPath: 'toySafety.hasLoosePartsDeclaration',
      });
    }
  }
  if (toy === null || toy.fillMaterial === null) {
    failures.push({
      code: 'TOY_FILL_MATERIAL_MISSING',
      message: 'Say what this toy is filled with. A child-safety record cannot be blank here.',
      fieldPath: 'toySafety.fillMaterial',
    });
  }
  if (toy === null || toy.eyeType === null) {
    failures.push({
      code: 'TOY_EYE_TYPE_MISSING',
      message:
        'Say what kind of eyes this toy has. Embroidered and safety-plastic eyes are treated very differently.',
      fieldPath: 'toySafety.eyeType',
    });
  }
  if (!hasHandShot) {
    failures.push({
      code: 'TOY_HAND_SHOT_MISSING',
      message: 'Add a photo of this toy held in the hand, so its real size against a person is clear.',
      fieldPath: 'media.IN_HAND_ON_BODY',
    });
  }
  const ageRecorded = toy !== null && toy.ageSuitabilityMonths !== null;
  if (!ageRecorded && !hasCareTag) {
    failures.push({
      code: 'TOY_AGE_OR_CARE_MISSING',
      message:
        'State the youngest age this toy is safe for, in months — or mark it not suitable under three.',
      fieldPath: 'toySafety.ageSuitabilityMonths',
    });
  }

  // ── 14. Age is required whenever loose parts are declared (THIS phase's addition) ────────────
  // An absent row fails too: we cannot confirm an age for a toy whose loose-parts status is
  // unrecorded, and the safe reading of "a toy with loose parts must state an age" is to require it.
  const loosePartsTrueOrUnknown = toy === null || toy.hasLoosePartsDeclaration === true;
  if (loosePartsTrueOrUnknown && !ageRecorded) {
    failures.push({
      code: 'TOY_LOOSE_PARTS_NEEDS_AGE',
      message:
        'This toy has loose parts, so it must say who it is safe for: the youngest age in months.',
      fieldPath: 'toySafety.ageSuitabilityMonths',
    });
  }

  // ── 15. A recorded OQ-15 certification decision (THIS phase's addition) ──────────────────────
  if (toy === null || toy.certificationDecision === null) {
    failures.push({
      code: 'TOY_CERTIFICATION_DECISION_MISSING',
      message:
        'Record the safety-certification decision for this toy before it goes live — certified, or India-only and why.',
      fieldPath: 'toySafety.certificationDecision',
    });
  }
}
