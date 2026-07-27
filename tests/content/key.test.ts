import { lastGoodKey } from '@repo/adapter-sanity/last-good';
import { describe, expect, it } from 'vitest';

/**
 * Phase 12B §2.3 — `lastGoodKey` is the ONE key function both the reader (`withLastGood`) and
 * phase 12C's webhook import. If it were not pure and stable, a publish would delete a key a
 * read never wrote and the page would freeze for ever with no error anywhere. These tests pin
 * the exact strings 12C will delete.
 */
describe('lastGoodKey (the shared cache-key function)', () => {
  it('given the same inputs, when called twice, then it returns the identical string', () => {
    expect(lastGoodKey('PAGE', 'about')).toBe(lastGoodKey('PAGE', 'about'));
  });

  it('given a PAGE slug, then the key is content:last-good:PAGE:{slug}', () => {
    expect(lastGoodKey('PAGE', 'about')).toBe('content:last-good:PAGE:about');
  });

  it('given a collection uuid, then the key embeds our uuid, not a slug (FR-CMS-004)', () => {
    expect(lastGoodKey('COLLECTION_EDITORIAL', 'a1b2c3d4')).toBe(
      'content:last-good:COLLECTION_EDITORIAL:a1b2c3d4',
    );
  });

  it('given the two list reads, then their keys are the stable list keys', () => {
    expect(lastGoodKey('JOURNAL_POST_LIST', 'all')).toBe('content:last-good:JOURNAL_POST_LIST:all');
    expect(lastGoodKey('HOME_MODULE_LIST', 'all')).toBe('content:last-good:HOME_MODULE_LIST:all');
  });

  it('given different ids of the same kind, then the keys differ', () => {
    expect(lastGoodKey('PAGE', 'about')).not.toBe(lastGoodKey('PAGE', 'shipping'));
  });
});
