export {
  COLOUR_CRITICAL_LEAF_CATEGORY_SLUGS,
  COLOUR_CRITICAL_ROLES,
  COLOUR_CRITICAL_TAGS,
  isColourCritical,
  MEDIA_ROLE_ORDER,
  sortMediaForGallery,
} from './roles';
export type { MediaItem } from './roles';

export { isAltTextValid, validateAltText } from './alt-text';
export type { AltTextContext, AltTextRejection } from './alt-text';

export {
  decideZoomAsset,
  isZoomEligibleRole,
  ZOOM_ELIGIBLE_ROLES,
  ZOOM_MAX_LONG_EDGE_PX,
  ZOOM_MIN_LONG_EDGE_PX,
  ZOOM_TOO_SMALL_MESSAGE,
} from './zoom';
export type { ZoomDecision } from './zoom';

export {
  checkUploadedImage,
  MEDIA_MAX_UPLOAD_BYTES,
  policyFor,
  UPLOAD_MAX_MEGAPIXELS,
  UPLOAD_MAX_PX,
  UPLOAD_MIN_PX,
} from './upload-policy';
export type {
  ImageKind,
  UploadPolicy,
  UploadRejection,
  UploadRejectionReason,
  UploadSurface,
} from './upload-policy';

export { sniffImageKind } from './magic-bytes';

export { IMAGE_PRESET_WIDTHS } from './ports';
export type { ImageFormat, ImagePreset, ImageUrlBuilder, ImageUrlRequest } from './ports';
