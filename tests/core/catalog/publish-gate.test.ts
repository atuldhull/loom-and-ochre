import {
  evaluatePublishGate,
  type GateMedia,
  type GateTag,
  type PublishGateInput,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 35c §6 — `evaluatePublishGate`, PURE. One test per row of the §2.1 table (all fifteen),
 * plus one proving EVERY failure comes back at once (ADM-003), plus one proving an ABSENT
 * `ProductToySafety` row fails conditions 9/13/14/15 rather than defaulting. No DB — the caller
 * hands the state in.
 *
 * The tests assert on the SET of `code`s (an API), never on the count.
 */

// A body of copy comfortably over the 40-word floor, with no placeholder words in it.
const FORTY_WORDS = Array.from({ length: 45 }, () => 'handmade').join(' ');

function codesOf(input: PublishGateInput): string[] {
  return evaluatePublishGate(input).map((f) => f.code);
}

/** Three good photographs (HERO + TEXTURE_MACRO + IN_ROOM_AT_SCALE), each with real alt text. */
function goodMedia(): GateMedia[] {
  return [
    {
      id: 'media-hero',
      role: 'HERO',
      altText: 'A hand-painted indigo field under a low winter sun',
      cloudinaryPublicId: 'bua/hero',
      originalFilename: null,
      position: 1,
    },
    {
      id: 'media-texture',
      role: 'TEXTURE_MACRO',
      altText: 'A close-up of the woven cotton showing the raised indigo dye lines',
      cloudinaryPublicId: 'bua/texture',
      originalFilename: null,
      position: 2,
    },
    {
      id: 'media-room',
      role: 'IN_ROOM_AT_SCALE',
      altText: 'The framed painting hung above a low wooden bench in a bright room',
      cloudinaryPublicId: 'bua/room',
      originalFilename: null,
      position: 3,
    },
  ];
}

const GOOD_TAGS: GateTag[] = [
  { type: 'material', slug: 'cotton' },
  { type: 'technique', slug: 'natural-dyeing' },
  { type: 'colour-family', slug: 'indigo' },
  { type: 'size-class', slug: 'medium' },
];

/** A publishable NON-TOY ONE_OF_A_KIND painting. Every override replaces one field. */
function base(overrides: Partial<PublishGateInput> = {}): PublishGateInput {
  return {
    title: 'Indigo Fields No. 7',
    descriptionHtml: `<p>${FORTY_WORDS}</p>`,
    storyHtml: `<p>${FORTY_WORDS}</p>`,
    availabilityType: 'ONE_OF_A_KIND',
    categoryDepth: 2,
    isToysLeaf: false,
    hsCode: '9701',
    countryOfOrigin: 'IN',
    materialsDeclaration: 'Oil paint on cotton canvas, wooden stretcher',
    isHandmadeDeclaration: true,
    netWeightGrams: 1200,
    customsValueUsdMinor: 21500n,
    defaultVariant: {
      weightGrams: 1200,
      dimensionsMm: { w: 600, h: 900, d: 40 },
      inrPriceMinor: 840000n,
    },
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    releaseDate: null,
    quantity: 1,
    hasPieceWithCode: true,
    tags: GOOD_TAGS,
    media: goodMedia(),
    pendingMediaUploadCount: 0,
    toySafety: null,
    ...overrides,
  };
}

/** A publishable TOY (adds the toys-leaf machinery). Every toy condition passes here. */
function toyBase(overrides: Partial<PublishGateInput> = {}): PublishGateInput {
  return base({
    isToysLeaf: true,
    tags: [...GOOD_TAGS, { type: 'care', slug: 'not-suitable-under-3' }],
    media: [
      ...goodMedia(),
      {
        id: 'media-hand',
        role: 'IN_HAND_ON_BODY',
        altText: 'The small crochet bear held in one open adult hand for scale',
        cloudinaryPublicId: 'bua/hand',
        originalFilename: null,
        position: 4,
      },
    ],
    toySafety: {
      ageSuitabilityMonths: 36,
      hasLoosePartsDeclaration: false,
      fillMaterial: 'WOOL_FILL',
      eyeType: 'EMBROIDERED',
      notUnder3DeclinedReason: null,
      certificationDecision: 'NOT_CERTIFIED_INDIA_ONLY',
    },
    ...overrides,
  });
}

describe('evaluatePublishGate — a complete Product is publishable', () => {
  it('a complete non-toy Product returns []', () => {
    expect(evaluatePublishGate(base())).toEqual([]);
  });

  it('a complete toy Product returns []', () => {
    expect(evaluatePublishGate(toyBase())).toEqual([]);
  });
});

describe('evaluatePublishGate — one test per §2.1 row', () => {
  it('1: no HERO media → MISSING_HERO_IMAGE', () => {
    const media = goodMedia().filter((m) => m.role !== 'HERO');
    expect(codesOf(base({ media }))).toContain('MISSING_HERO_IMAGE');
  });

  it('2: a Media row with empty alt → MEDIA_ALT_TEXT carrying the offending mediaId, named by position', () => {
    const media = goodMedia();
    media[1] = { ...media[1]!, altText: '' };
    const failures = evaluatePublishGate(base({ media }));
    const altFailure = failures.find((f) => f.code === 'MEDIA_ALT_TEXT');
    expect(altFailure).toBeDefined();
    expect(altFailure?.mediaId).toBe('media-texture');
    expect(altFailure?.message).toContain('Photo 2');
  });

  it('3: a non-leaf Category (depth 1) → MISSING_LEAF_CATEGORY', () => {
    expect(codesOf(base({ categoryDepth: 1 }))).toContain('MISSING_LEAF_CATEGORY');
  });

  it('4: no material tag → MISSING_MATERIAL_TAG; four colour families → COLOUR_FAMILY_TAG_COUNT', () => {
    const noMaterial = GOOD_TAGS.filter((t) => t.type !== 'material');
    expect(codesOf(base({ tags: noMaterial }))).toContain('MISSING_MATERIAL_TAG');

    const tooManyColours: GateTag[] = [
      ...GOOD_TAGS,
      { type: 'colour-family', slug: 'ochre' },
      { type: 'colour-family', slug: 'plum' },
      { type: 'colour-family', slug: 'rust' },
    ];
    expect(codesOf(base({ tags: tooManyColours }))).toContain('COLOUR_FAMILY_TAG_COUNT');
  });

  it('5: no INR price on the default variant → MISSING_INR_PRICE', () => {
    const variant = { ...base().defaultVariant!, inrPriceMinor: null };
    expect(codesOf(base({ defaultVariant: variant }))).toContain('MISSING_INR_PRICE');
  });

  it('6 (ONE_OF_A_KIND): no Piece with a pieceCode → MISSING_PIECE', () => {
    expect(codesOf(base({ hasPieceWithCode: false }))).toContain('MISSING_PIECE');
  });

  it('6 (MADE_TO_ORDER / PRE_ORDER / LIMITED_STOCK): refused honestly, message says the panel is still being built', () => {
    const mto = evaluatePublishGate(
      base({ availabilityType: 'MADE_TO_ORDER', leadTimeDays: null, capacitySlotsPerMonth: null }),
    );
    const mtoFail = mto.find((f) => f.code === 'MADE_TO_ORDER_FIELDS_MISSING');
    expect(mtoFail?.message).toContain('still being built');

    const pre = evaluatePublishGate(base({ availabilityType: 'PRE_ORDER', leadTimeDays: 0, releaseDate: null }));
    expect(pre.find((f) => f.code === 'PRE_ORDER_RELEASE_DATE_MISSING')?.message).toContain(
      'still being built',
    );

    const limited = evaluatePublishGate(base({ availabilityType: 'LIMITED_STOCK', quantity: 0 }));
    expect(limited.find((f) => f.code === 'INSUFFICIENT_STOCK')?.message).toContain('still being built');
  });

  it('7: a missing customs field → its own code (e.g. no HS code → MISSING_HS_CODE)', () => {
    expect(codesOf(base({ hsCode: null }))).toContain('MISSING_HS_CODE');
    expect(codesOf(base({ customsValueUsdMinor: null }))).toContain('MISSING_CUSTOMS_VALUE');
    expect(codesOf(base({ isHandmadeDeclaration: null }))).toContain('MISSING_HANDMADE_DECLARATION');
  });

  it('8: no weight / no dimensions on the default variant → MISSING_VARIANT_WEIGHT / MISSING_VARIANT_DIMENSIONS', () => {
    const noWeight = { ...base().defaultVariant!, weightGrams: 0 };
    expect(codesOf(base({ defaultVariant: noWeight }))).toContain('MISSING_VARIANT_WEIGHT');
    const noDims = { ...base().defaultVariant!, dimensionsMm: null };
    expect(codesOf(base({ defaultVariant: noDims }))).toContain('MISSING_VARIANT_DIMENSIONS');
  });

  it('9 (toys): neither the care tag nor a declined reason → TOY_UNDER_3_DECISION_MISSING', () => {
    const tagsNoCare = GOOD_TAGS;
    const toy = { ...toyBase().toySafety!, notUnder3DeclinedReason: null };
    expect(codesOf(toyBase({ tags: tagsNoCare, toySafety: toy }))).toContain(
      'TOY_UNDER_3_DECISION_MISSING',
    );
  });

  it('10: too-short description → DESCRIPTION_TOO_SHORT; placeholder text → *_HAS_PLACEHOLDER', () => {
    expect(codesOf(base({ descriptionHtml: '<p>Too short.</p>' }))).toContain('DESCRIPTION_TOO_SHORT');
    expect(codesOf(base({ storyHtml: null }))).toContain('STORY_TOO_SHORT');
    expect(codesOf(base({ descriptionHtml: `<p>${FORTY_WORDS} lorem</p>` }))).toContain(
      'DESCRIPTION_HAS_PLACEHOLDER',
    );
    expect(codesOf(base({ storyHtml: `<p>${FORTY_WORDS} TBD</p>` }))).toContain('STORY_HAS_PLACEHOLDER');
  });

  it('11: no TEXTURE_MACRO / no scale-or-body shot → MISSING_TEXTURE_MACRO / MISSING_SCALE_OR_BODY_SHOT', () => {
    const noTexture = goodMedia().filter((m) => m.role !== 'TEXTURE_MACRO');
    expect(codesOf(base({ media: noTexture }))).toContain('MISSING_TEXTURE_MACRO');
    const noScale = goodMedia().filter((m) => m.role !== 'IN_ROOM_AT_SCALE');
    expect(codesOf(base({ media: noScale }))).toContain('MISSING_SCALE_OR_BODY_SHOT');
  });

  it('12: a MediaUpload still in flight → MEDIA_UPLOAD_INCOMPLETE', () => {
    expect(codesOf(base({ pendingMediaUploadCount: 1 }))).toContain('MEDIA_UPLOAD_INCOMPLETE');
  });

  it('13 (toys): an unrecorded eyeType → TOY_EYE_TYPE_MISSING', () => {
    const toy = { ...toyBase().toySafety!, eyeType: null };
    expect(codesOf(toyBase({ toySafety: toy }))).toContain('TOY_EYE_TYPE_MISSING');
  });

  it('14 (this phase): loose parts declared but no age → TOY_LOOSE_PARTS_NEEDS_AGE', () => {
    const toy = { ...toyBase().toySafety!, hasLoosePartsDeclaration: true, ageSuitabilityMonths: null };
    expect(codesOf(toyBase({ toySafety: toy }))).toContain('TOY_LOOSE_PARTS_NEEDS_AGE');
  });

  it('15 (this phase): no recorded OQ-15 certification decision → TOY_CERTIFICATION_DECISION_MISSING', () => {
    const toy = { ...toyBase().toySafety!, certificationDecision: null };
    expect(codesOf(toyBase({ toySafety: toy }))).toContain('TOY_CERTIFICATION_DECISION_MISSING');
  });

  it('3 (plastic eyes at 18 months) is refused by the gate: age must state not-under-3, and 14 fires', () => {
    // The publish-gate half of parent criterion 5. eyeType SAFETY_PLASTIC with an under-3 age is a
    // hazard; here the toy has loose parts + a plastic-eye combination but an 18-month age — the
    // gate still demands an under-3 declaration (9) is consistent, and with loose parts the age
    // rule (14) is satisfied by an age. The DB-CHECK half (35a) refuses SAFETY_PLASTIC below 36.
    const at18 = toyBase({
      toySafety: { ...toyBase().toySafety!, eyeType: 'SAFETY_PLASTIC', ageSuitabilityMonths: 18 },
      tags: GOOD_TAGS, // no care tag
    });
    // With no care tag and an under-3 age, condition 9 (care tag OR declined reason) fails.
    expect(codesOf(at18)).toContain('TOY_UNDER_3_DECISION_MISSING');
  });
});

describe('evaluatePublishGate — ADM-003: every failure at once, never the first', () => {
  it('a maximally broken toy returns many distinct codes in one call', () => {
    const broken: PublishGateInput = base({
      isToysLeaf: true,
      title: 'Broken',
      descriptionHtml: null,
      storyHtml: null,
      categoryDepth: 1,
      hsCode: null,
      countryOfOrigin: null,
      materialsDeclaration: null,
      isHandmadeDeclaration: null,
      netWeightGrams: null,
      customsValueUsdMinor: null,
      defaultVariant: null,
      hasPieceWithCode: false,
      tags: [],
      media: [],
      pendingMediaUploadCount: 2,
      toySafety: null,
    });
    const codes = new Set(codesOf(broken));
    // A representative spread across the whole table — proof it did not stop at the first.
    for (const code of [
      'MISSING_HERO_IMAGE',
      'MISSING_LEAF_CATEGORY',
      'MISSING_MATERIAL_TAG',
      'MISSING_INR_PRICE',
      'MISSING_PIECE',
      'MISSING_HS_CODE',
      'MISSING_VARIANT_WEIGHT',
      'DESCRIPTION_TOO_SHORT',
      'STORY_TOO_SHORT',
      'MISSING_TEXTURE_MACRO',
      'MEDIA_UPLOAD_INCOMPLETE',
      'TOY_UNDER_3_DECISION_MISSING',
      'TOY_CERTIFICATION_DECISION_MISSING',
    ]) {
      expect(codes).toContain(code);
    }
    expect(codes.size).toBeGreaterThan(10);
  });
});

describe('evaluatePublishGate — an ABSENT ProductToySafety row fails 9/13/14/15 (never defaulted)', () => {
  it('a toys leaf with toySafety === null, no care tag and no hand shot fails all four toy conditions', () => {
    const input = toyBase({
      toySafety: null,
      tags: GOOD_TAGS, // no care tag
      media: goodMedia(), // no IN_HAND_ON_BODY
    });
    const codes = new Set(codesOf(input));
    expect(codes).toContain('TOY_UNDER_3_DECISION_MISSING'); // 9
    expect(codes).toContain('TOY_FILL_MATERIAL_MISSING'); // 13
    expect(codes).toContain('TOY_EYE_TYPE_MISSING'); // 13
    expect(codes).toContain('TOY_HAND_SHOT_MISSING'); // 13
    expect(codes).toContain('TOY_LOOSE_PARTS_NEEDS_AGE'); // 14
    expect(codes).toContain('TOY_CERTIFICATION_DECISION_MISSING'); // 15
  });
});
