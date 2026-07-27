import { isAltTextValid, validateAltText } from '@repo/core';
import type { AltTextContext } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * core/media/alt-text — the G-2 domain guard (PRD §16.6.3, ADM-095), built in phase 8 for the
 * phase-35 publish gate to call and widened in phase 35b: the signature now returns
 * `AltTextRejection | null` (null === valid), the context field is `originalFilename` (nullable —
 * a seeded/legacy Media row has none), and the length floor is 15 (raised 10 → 15 by ADM-095;
 * the DB CHECK was raised to match in 35a). Every phase-8 rule is preserved.
 */

const context: AltTextContext = {
  productTitle: 'Café Kachni No. 7',
  cloudinaryPublicId: 'loom-and-ochre/seed/cafe-kachni-no-7/hero',
  originalFilename: 'IMG_4021.jpg',
};

describe('validateAltText — refusals (§16.6.3 G-2)', () => {
  it('given an empty or whitespace-only alt, when validated, then EMPTY', () => {
    expect(validateAltText('', context)).toBe('EMPTY');
    expect(validateAltText('   ', context)).toBe('EMPTY');
  });

  it('given fewer than 15 characters, when validated, then TOO_SHORT (the floor is ADM-095, not 10)', () => {
    expect(validateAltText('Blue art', context)).toBe('TOO_SHORT');
    // Exactly 14 characters is still too short; exactly 15 clears the floor.
    expect('A tiny sparrow'.length).toBe(14);
    expect(validateAltText('A tiny sparrow', context)).toBe('TOO_SHORT');
    expect('A tiny sparrows'.length).toBe(15);
    expect(validateAltText('A tiny sparrows', context)).toBeNull();
  });

  it('given the Product title (any case, any padding), when validated, then EQUALS_TITLE', () => {
    expect(validateAltText('Café Kachni No. 7', context)).toBe('EQUALS_TITLE');
    expect(validateAltText('  CAFÉ KACHNI NO. 7  ', context)).toBe('EQUALS_TITLE');
  });

  it('given the title with accents STRIPPED and extra internal spacing, when validated, then EQUALS_TITLE (accent- and whitespace-insensitive)', () => {
    expect(validateAltText('cafe   kachni   no. 7', context)).toBe('EQUALS_TITLE');
  });

  it('given the cloudinaryPublicId — whole, or its last path segment — when validated, then EQUALS_FILENAME', () => {
    expect(validateAltText('loom-and-ochre/seed/cafe-kachni-no-7/hero', context)).toBe(
      'EQUALS_FILENAME',
    );
  });

  it('given the originalFilename with or without its extension, when validated, then EQUALS_FILENAME', () => {
    expect(validateAltText('IMG_4021.jpg', context)).toBe('EQUALS_FILENAME');
    expect(validateAltText('img_4021', context)).toBe('EQUALS_FILENAME');
  });

  it.each(['image', 'photo', 'product', 'picture', 'img', 'untitled', 'n/a', '-'])(
    'given the placeholder word "%s" (any case), when validated, then PLACEHOLDER_WORD — not TOO_SHORT',
    (word) => {
      expect(validateAltText(word, context)).toBe('PLACEHOLDER_WORD');
      expect(validateAltText(word.toUpperCase(), context)).toBe('PLACEHOLDER_WORD');
    },
  );

  it.each(['image of', 'photo of', 'picture of'])(
    'given an alt opening with "%s" (any case), when validated, then PLACEHOLDER_PREFIX',
    (opener) => {
      expect(validateAltText(`${opener} a shawl on handmade paper`, context)).toBe(
        'PLACEHOLDER_PREFIX',
      );
      expect(validateAltText(`${opener.toUpperCase()} a shawl on handmade paper`, context)).toBe(
        'PLACEHOLDER_PREFIX',
      );
    },
  );
});

describe('validateAltText — acceptance', () => {
  it('given a real 15+ character human sentence, when validated, then null (valid)', () => {
    expect(
      validateAltText('The mirror image of two peacocks facing a stylised lotus stem.', context),
    ).toBeNull();
    // Merely CONTAINING "image" or the title is fine — only exact matches and openers are refused.
    expect(
      validateAltText(
        'Café Kachni No. 7 seen from the back, deckled edges and a pencil signature.',
        context,
      ),
    ).toBeNull();
  });
});

describe('validateAltText — originalFilename absent (the seeded/legacy Media row)', () => {
  const noFilename: AltTextContext = {
    productTitle: 'The Tree of Life at First Light',
    cloudinaryPublicId: 'loom-and-ochre/seed/the-tree-of-life-at-first-light/hero',
    // originalFilename deliberately absent — every seeded row has none (35a §2.4e).
  };

  it('given a valid sentence and NO filename, when validated, then still accepted (the missing filename skips only EQUALS_FILENAME)', () => {
    const seededAlt =
      'A Madhubani tree of life filling the sheet, its canopy woven from fine kachni lines in ochre and vermilion.';
    expect(validateAltText(seededAlt, noFilename)).toBeNull();
  });

  it('given NO filename, when validated, then every OTHER rule still fires', () => {
    expect(validateAltText('', noFilename)).toBe('EMPTY');
    expect(validateAltText('photo', noFilename)).toBe('PLACEHOLDER_WORD');
    expect(validateAltText('photo of a shawl and its border', noFilename)).toBe(
      'PLACEHOLDER_PREFIX',
    );
    expect(validateAltText('the tree of life at first light', noFilename)).toBe('EQUALS_TITLE');
    // The cloudinaryPublicId is a separate signal and still fires with the filename absent.
    expect(
      validateAltText('loom-and-ochre/seed/the-tree-of-life-at-first-light/hero', noFilename),
    ).toBe('EQUALS_FILENAME');
    expect(validateAltText('Blue art', noFilename)).toBe('TOO_SHORT');
  });

  it('given originalFilename explicitly null, when validated, then it behaves exactly like absent', () => {
    expect(validateAltText('A hand-inked sparrow on paper', { ...noFilename, originalFilename: null })).toBeNull();
  });
});

describe('isAltTextValid — the predicate form', () => {
  it('given the same inputs, when called, then it agrees with validateAltText', () => {
    expect(isAltTextValid('', context)).toBe(false);
    expect(isAltTextValid('untitled', context)).toBe(false);
    expect(
      isAltTextValid('A close view of ochre pooling in the grain of handmade paper.', context),
    ).toBe(true);
  });
});
