import { collectionEditorial } from './collection-editorial';
import { homeModule } from './home-module';
import { journalPost } from './journal-post';
import { page } from './page';
import { imageBlock, productBlock, pullQuote } from './portable-text';

/**
 * The whole Sanity content model (phase 12A §2.1).
 *
 * Exactly FOUR document types — PAGE, JOURNAL_POST, COLLECTION_EDITORIAL, HOME_MODULE
 * (canon §8.2 #40 closes this list; there is no CARE_RITUAL). Plus the three closed
 * Portable Text custom object blocks. The DM-10 gate (`scripts/assert-dm-10.ts`) walks
 * every one of these recursively.
 */
export const documentTypes = [page, journalPost, collectionEditorial, homeModule];

export const objectTypes = [imageBlock, productBlock, pullQuote];

export const schemaTypes = [...documentTypes, ...objectTypes];
