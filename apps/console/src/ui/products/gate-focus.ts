/**
 * The `fieldPath` → DOM-focus mapping for the Ready-to-publish checklist (phases 35f + 35g).
 *
 * The checklist RENDERS `evaluatePublishGate`'s output and re-derives NOTHING (the third trap). This
 * module does not restate a rule either: it routes a failure's `fieldPath` — a string the gate
 * produced — to the id of the element that "Fix this" should focus. Every `fieldPath` the gate can
 * emit resolves here to a REAL, focusable element (a panel section carries `tabIndex={-1}`, or a
 * concrete input), so no `Fix this` is a broken promise (criterion 2).
 *
 * The routing reads only the fieldPath's leading segment (or the exact string); it never names a
 * gate rule or a threshold — those live in `core/catalog/publish-gate.ts` and nowhere else in the
 * console app (criterion 3).
 */

/** The CopyPanel's form id — its inputs are `${COPY_FORM_ID}-${fieldName}` (ConsoleForm's scheme). */
export const COPY_FORM_ID = 'product-copy';

/** The id of the honest region that holds every not-yet-buildable fix (35h photos / 36 availability). */
export const PENDING_PANELS_ID = 'product-pending-panels';

/** The 35h media panel section ids (each `<section>` carries `tabIndex={-1}` so it can take focus). */
export const MEDIA_QUEUE_PANEL_ID = 'panel-media';
export const ALT_TEXT_PANEL_ID = 'panel-alt-text';

/** The 35g panel section ids (each `<section>` carries `tabIndex={-1}` so it can take focus). */
export const ORGANISATION_PANEL_ID = 'panel-organisation';
export const CUSTOMS_PANEL_ID = 'panel-customs';
export const TOY_SAFETY_PANEL_ID = 'panel-toy-safety';
export const PRICE_PANEL_ID = 'panel-price';
export const SEO_PANEL_ID = 'panel-seo';
export const PUBLISH_PANEL_ID = 'panel-publish';

/** The two copy fields whose textarea exists (35f). */
const EDITABLE_COPY_FIELDS: ReadonlySet<string> = new Set(['storyHtml', 'descriptionHtml']);

/**
 * The exact `fieldPath` → element id map for 35g. A concrete input id where one exists (nicer focus),
 * else the panel section id. Anything not here falls through to leading-segment routing below.
 */
const EXACT: Readonly<Record<string, string>> = {
  // Organisation
  categoryId: ORGANISATION_PANEL_ID,
  'tags.material': ORGANISATION_PANEL_ID,
  'tags.technique': ORGANISATION_PANEL_ID,
  'tags.colour-family': ORGANISATION_PANEL_ID,
  'tags.size-class': ORGANISATION_PANEL_ID,
  // Customs (concrete inputs)
  hsCode: 'customs-hs',
  countryOfOrigin: 'customs-country',
  materialsDeclaration: 'customs-materials',
  isHandmadeDeclaration: CUSTOMS_PANEL_ID,
  netWeightGrams: 'customs-net-weight',
  customsValueUsdMinor: 'customs-value',
  // Price
  'price.INR': 'price-inr',
  // Toy safety (concrete inputs where they exist)
  'toySafety.ageSuitabilityMonths': 'toy-age',
  'toySafety.notUnder3': 'toy-declined-reason',
};

/** Where a failure's `fieldPath` should move focus. Pure routing over gate DATA — never a rule. */
export function focusTargetId(fieldPath: string): string {
  // The two 35f copy fields focus their real textarea.
  if (EDITABLE_COPY_FIELDS.has(fieldPath)) return `${COPY_FORM_ID}-${fieldPath}`;

  const exact = EXACT[fieldPath];
  if (exact !== undefined) return exact;

  // A per-photograph alt-text failure (`media.{mediaId}.altText`) belongs to the AltTextPanel, where
  // the description is written; every other `media.*` / `mediaUploads` failure belongs to the
  // MediaQueuePanel (the upload queue, the roles, the gallery) — both 35h panels (criterion 2).
  if (/^media\..+\.altText$/.test(fieldPath)) return ALT_TEXT_PANEL_ID;

  // Leading-segment routing for everything else the gate can emit.
  const head = fieldPath.split('.')[0] ?? fieldPath;
  switch (head) {
    case 'tags':
      return ORGANISATION_PANEL_ID;
    case 'variant':
      return CUSTOMS_PANEL_ID;
    case 'toySafety':
      return TOY_SAFETY_PANEL_ID;
    case 'media':
    case 'mediaUploads':
      // 35h: the photographs panel now exists — a missing lead/texture/scale shot, or an incomplete
      // upload, focuses it instead of the honest "coming soon" region.
      return MEDIA_QUEUE_PANEL_ID;
    default:
      // availability / quantity (36), piece — still no panel: the honest "more panels are coming"
      // region, which is exactly "the panel that will hold it".
      return PENDING_PANELS_ID;
  }
}
