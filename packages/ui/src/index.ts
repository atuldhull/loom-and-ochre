export { cn } from './cn';

// Phase 15e — the ONE image component. Every image slot on the site goes through ImageFrame;
// nothing else in the storefront or the design system may emit an `<img>` (AC 6, gated by
// tests/lint/one-image-component.test.ts).
export { hasUsableSource, ImageFrame } from './media/image-frame';
export { aspectClass } from './media/aspect-class';
export type { ImageFrameProps, ImageFrameSource, ImageFrameSourceSet } from './media/image-frame';
export { motifHash, motifVariant, PlaceholderMotif } from './media/placeholder-motif';
export type { MotifVariant, PlaceholderMotifProps } from './media/placeholder-motif';

// Phase 13c — the editorial teaser card, in the design system so phase 14's /journal reuses it.
export { JournalCard } from './journal/JournalCard';
export type { JournalCardMedia, JournalCardProps } from './journal/JournalCard';

// Phase 14c — the Journal Post live product block and the shop-the-story rail.
export {
  JournalProductBlock,
  JournalProductBlockCaption,
  SEE_PIECE_CTA,
} from './journal/journal-product-block';
export type {
  JournalProductBlockProps,
  JournalProductImage,
} from './journal/journal-product-block';
export { ShopTheStoryRail } from './journal/shop-the-story-rail';

// Phase 13a — the shared listing chrome (one breadcrumbs, one sort control — never a fork),
// the honest in-region error block and the inert commission pointer.
export { Breadcrumbs } from './breadcrumbs';
export type { Crumb } from './breadcrumbs';
export { SortControl } from './listing/sort-control';
export { ErrorState } from './feedback/error-state';
export { CommissionCTA } from './commission-cta';

export { Badge, BADGE_VARIANTS } from './primitives/badge';
export type { BadgeVariant } from './primitives/badge';
export { Button, BUTTON_SIZES, BUTTON_VARIANTS } from './primitives/button';
export type { ButtonProps, ButtonSize, ButtonVariant } from './primitives/button';
export { Container, CONTAINER_WIDTHS } from './primitives/container';
export type { ContainerWidth } from './primitives/container';
export { describedBy, errorId, Field, hintId } from './primitives/field';
export type { FieldProps } from './primitives/field';
export { Link, LINK_VARIANTS } from './primitives/link';
export type { LinkProps, LinkVariant } from './primitives/link';
export { Price, PriceNotRenderableError } from './primitives/price';
export type { PriceProps } from './primitives/price';
export { VisuallyHidden } from './primitives/visually-hidden';

export { CATEGORY_TREE, categoryHref, leafHref } from './nav/categories';
export type { L1, L2 } from './nav/categories';

export { CONTACT_PATH, contactHref, ENQUIRE_ON_WHATSAPP, EnquiryCta } from './enquiry/enquiry-cta';

export { AvailabilityModule } from './pdp/availability-module';
export { BuyBox } from './pdp/buy-box';
export { BuyBoxDynamic, selectionAnnouncement } from './pdp/buy-box-dynamic';
export {
  AXIS_LABELS,
  buildBuyBoxModel,
  closedOptionsOf,
  stickyBarVariantsOf,
  VARIANT_AXES,
} from './pdp/buy-box-model';
export type {
  BuyBoxAxis,
  BuyBoxModel,
  BuyBoxVariantSnapshot,
  StickyBarVariant,
  VariantAxisName,
} from './pdp/buy-box-model';
export { CoaPromise } from './pdp/coa-promise';
export { DeliveryPromiseLine } from './pdp/delivery-promise';
export { EditionStrip } from './pdp/edition-strip';
export { PdpSelectionProvider, PdpVariantPane, usePdpSelection } from './pdp/pdp-selection';
export type { PdpSelection } from './pdp/pdp-selection';
export { PdpPrice } from './pdp/price';
export {
  CLAMP_LINE,
  QuantityStepper,
  TRADE_LINE_CTA,
  TRADE_LINE_TEXT,
} from './pdp/quantity-stepper';
export { SoldAvailability, WITHDRAWN_LINE } from './pdp/sold-state';
export { StickyBuyBar } from './pdp/sticky-buy-bar';
export { NOT_MADE_CTA, NOT_MADE_LINE, VariantSelector } from './pdp/variant-selector';

// Phase 10a — the PDP trust modules.
export { SafetyLine } from './pdp/safety-line';
export {
  HANDMADE_MEANING_COPY,
  HANDMADE_MEANING_HEADING,
  handmadeMeaningParagraphs,
  VariancePromise,
  varianceLine,
} from './pdp/variance-promise';
export { StoryModule } from './pdp/story-module';
export { ProvenanceModule } from './pdp/provenance-module';
export type { MakersMarkImage, MaterialsRow, ProvenanceBlock } from './pdp/provenance-module';
export {
  ColourTruthModule,
  COLOUR_TRUTH_DISCLAIMER,
  PAINTING_COLOUR_LINE,
} from './pdp/colour-truth-module';
export { CareModule } from './pdp/care-module';
export {
  RETURNS_FINAL_SALE_LINE,
  RETURNS_HOW_LINE,
  RETURNS_SECONDS_LINE,
  ReturnsModule,
  returnsBody,
  returnsHeadline,
} from './pdp/returns-module';
export { MakerModule } from './pdp/maker-module';
export type { MakerPortrait } from './pdp/maker-module';
export { InlineDisclosure, MobileAccordion } from './pdp/pdp-disclosures';

// Phase 10B — dimensions, units and scale.
export { DimensionsModule, VariantDimensions } from './pdp/dimensions-module';
export { ScaleDiagram, referenceFor, scaleRelationPhrase } from './pdp/scale-diagram';
export type { ScaleReferenceSlug } from './pdp/scale-diagram';
export { UNIT_ANNOUNCEMENTS, UnitToggle } from './pdp/unit-toggle';
export {
  SIMILAR_HEADING,
  SIMILAR_HEADING_SOLD,
  SIMILAR_RAIL_SIZE,
  SimilarPiecesRail,
} from './pdp/similar-pieces-rail';
export type { SimilarRailCard } from './pdp/similar-pieces-rail';

export { ProductCard, productCardBadgeVariant } from './product-card/product-card';
export type { ProductCardMedia, ProductCardProps } from './product-card/product-card';

// Phase 12E — the APG accordion (FAQ) and the anchored, deep-linkable care section.
export { Accordion } from './content/accordion';
export { CareHubSection } from './content/care-hub-section';

// Phase 12D — the editorial content renderer and the /pages/* productBlock.
export { PortableTextRenderer } from './content/portable-text-renderer';
export type { PortableTextResolvers } from './content/portable-text-renderer';
export {
  ContentProductBlock,
  ContentProductBlockCaption,
  ContentProductCommerce,
  ContentProductCommerceSkeleton,
} from './content/content-product-block';
export type { ContentProductImage } from './content/content-product-block';
export { ProductCardSkeleton } from './product-card/product-card-skeleton';
export { ProductGrid } from './product-card/product-grid';

export { Footer } from './shell/footer';
export { Header } from './shell/header';
export { MenuSheet } from './shell/menu-sheet';
export { NavPanel } from './shell/nav-panel';
export { SkipLink } from './shell/skip-link';

export { contrastRatio, formatRatio, parseHex, relativeLuminance } from './tokens/contrast';
export {
  breakpointTokens,
  colorTokens,
  containerTokens,
  easeTokens,
  elevationTokens,
  fontTokens,
  motionTokens,
  radiusTokens,
  responsiveTokens,
  spaceTokens,
  tokenCssVariables,
  tokens,
  typeTokens,
} from './tokens/tokens';
export type {
  ColorToken,
  EaseToken,
  ElevationToken,
  MotionToken,
  RadiusToken,
  SpaceToken,
  Tokens,
  TypeToken,
} from './tokens/tokens';
