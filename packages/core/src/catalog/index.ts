export {
  CollectionMembersUnavailableError,
  CurrencyUnpricedError,
  EditionNotFoundError,
  MtoHorizonExhaustedError,
} from './errors';
export { schemaAvailabilityOf } from './availability';
export type {
  CatalogListingRepository,
  CatalogRepository,
  CollectionRepository,
  HomeRepository,
  PdpRepository,
} from './ports';
export type {
  AvailabilityInput,
  AvailabilityType,
  AvailabilityView,
  BadgeCapacity,
  BadgeInput,
  BadgeTone,
  CtaKind,
  CtaState,
  SchemaAvailability,
  CardImage,
  CatalogProduct,
  CatalogVariant,
  Category,
  CategoryNode,
  CategoryTileMedia,
  Collection,
  CollectionCounts,
  CollectionDetail,
  DimensionsMm,
  DropReason,
  DropReasonCode,
  Edition,
  FacetGroup,
  FacetParam,
  FacetSelection,
  FacetValue,
  HomeSpotlight,
  InventorySnapshot,
  IsoDateString,
  ListingQuery,
  ListingResult,
  ListingScope,
  Media,
  MediaOwnerType,
  MediaRole,
  Piece,
  ProductCardView,
  ProductStatus,
  Redirect,
  RestockPolicy,
  SortKey,
  Tag,
  TagType,
} from './types';

export {
  FACET_VALUE_CAP,
  FACET_VALUE_REGISTER,
  isPassThroughParam,
  isUnder3Safe,
  orientationOf,
  parseFacets,
  priceBandsFor,
  priceMajorToMinor,
} from './facets';
export type { Orientation, ParsedFacets, RawSearchParams } from './facets';

export {
  AVAILABILITY_RANK,
  COLLECTION_SORT_KEYS,
  collectionDefaultSort,
  collectionNewestBy,
  collectionOrderByTerms,
  compareCards,
  NEW_ARRIVALS_COLLECTION_SLUG,
  orderByTerms,
  parseCollectionSortKey,
  parseSortKey,
  pinningApplies,
  SOLD_ARCHIVE_COLLECTION_SLUG,
  SORT_KEYS,
} from './sort';
export type {
  CollectionOrderByColumn,
  CollectionOrderByTerm,
  CollectionSortKey,
  OrderByColumn,
  OrderByTerm,
  SortableCard,
} from './sort';

// Phase 13a — the collection page's computed sentences (NN-01/NN-02: words, never a timer).
export {
  clampIntroWords,
  COLLECTION_CLOSED_LINE,
  collectionMadeBetweenLine,
  collectionMetaStrip,
  collectionOpensLine,
} from './collection-copy';

export { featuredScore, storyWordCount } from './featured-score';
export type { FeaturedScoreInput } from './featured-score';

export { availabilityBadge, availableQuantity, BADGE_COPY, fillCopy } from './badge';

export { CTA_COPY, resolveAvailability } from './availability';

// Phase 14c — the Journal Post live product block projection (one read feeds block + rail + JSON-LD).
export { isLiveProductBlock, productBlockSoldLine } from './product-block-projection';
export type { ProductBlockProjection } from './product-block-projection';

// Phase 10B — dimensions, units and scale (PRD §7.13; §3.1.3 FR-PDP-007).
export {
  DEPTH_TRIVIAL_UNDER_MM,
  DIMENSION_SEPARATOR,
  formatDimensions,
  formatLength,
  formatWeight,
  formatWeightMetric,
  gramsToLbOz,
  isFrameVariant,
  longestSideOf,
  mmToCm,
  mmToInchFraction,
  parseDimensionsMm,
  resolveUnits,
  SIZE_CLASS_LABELS,
  SIZE_CLASS_LABELS_IN,
  sizeClassFor,
} from './dimensions';
export type { SizeClass, Unit } from './dimensions';

export type { PdpEditionView, PdpVariantView, PdpView } from './pdp-view';

export { formatMoney, formatPriceRange, formatShortDate } from './price-format';

export { PRICE_PARAM, relaxationCandidateParams, zeroResultsLadder } from './zero-results';
export type { RelaxationOption, ZeroResultsCandidate, ZeroResultsPlan } from './zero-results';

// Phase 10a — the PDP trust modules' pure domain (safety FIRST: canon §4.5 TSG-01…TSG-03).
export {
  AGE_ROW_SAFE,
  AGE_ROW_WARNING,
  requiresUnderThreeWarning,
  TOY_SAFETY_FACTS_MISSING,
  toySafetyFactsAreMissing,
  UNDER_THREE_SAFETY_LINE,
} from './safety';
export type { ToySafetyFacts } from './safety';
// Phase 35b — the single under-3 derivation + the two copy strings (their only home).
export {
  isNotSuitableUnder3,
  UNDER_3_CARE_TAG,
  UNDER_3_WARNING_LONG,
  UNDER_3_WARNING_SHORT,
} from './toy-safety';
export type { ToySafety } from './toy-safety';
export { CARE_COPY, CARE_TAG_SLUGS, CareCopyMissingError, careSentencesFor } from './care-copy';
export type { CareTagSlug } from './care-copy';
// Phase 35c — the publish gate (ADM-060): the single source of truth for "can this publish?".
export { evaluatePublishGate, MIN_PUBLISH_WORDS } from './publish-gate';
export type {
  GateDefaultVariant,
  GateFailure,
  GateMedia,
  GateTag,
  GateToySafety,
  PublishGateInput,
} from './publish-gate';
export { formatHours, HOURS_UNIT_PHRASES, hoursLine } from './hours-copy';
export { parseProvenance, provenanceLineOf } from './provenance';
export type { Provenance, ProvenanceMaterial, ProvenanceTechnique } from './provenance';
export { sanitizeStoryHtml } from './story-html';
