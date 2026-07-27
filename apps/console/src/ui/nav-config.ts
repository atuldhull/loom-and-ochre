/**
 * nav-config — the SINGLE source of every Console destination (phase 34a §2.3; PRD §10.2.2 and
 * the §5.2.0.4 route map).
 *
 * Nothing else in the Console may declare a destination. 34b imports THIS file and fills the
 * badge values; the label, the route and the `badgeKey` all live here and only here, so the left
 * rail, the bottom bar and the More sheet can never drift from one another or from the route map.
 *
 * **Routes are the §5.2.0.4 names, not remembered ones**: `/deleted` (not `/recently-deleted`),
 * `/settings/search`, `/audit`, `/analytics`, `/reports`, `/taxonomy`, `/production`, `/returns`.
 * `/collections` (PAGE-ADM-10) is a documented CHILD of Products — it hangs off the Products
 * destination, never the bottom bar.
 *
 * This file is framework-free data: it is imported by a server layout (which passes the badge
 * values in) AND by a client nav component (which draws them), so it carries no `server-only`
 * fence and no React.
 */

/**
 * The eight badge keys §10.2.2 prints. **In this sub-phase every one renders the literal `—`**,
 * NEVER `0` and NEVER a count query (ADM-124: "—" is not "zero"). 34b wires each key to the one
 * server-computed dashboard repository (ADM-120 — the badge and the Today row are the same
 * number). A destination with no `badgeKey` carries no badge at all.
 */
export type BadgeKey =
  | 'needsYouNow'
  | 'ordersNeedingAction'
  | 'needsWork'
  | 'lowStock'
  | 'pastSla'
  | 'unanswered'
  | 'pending'
  | 'missingAlt';

/** A destination reachable from another (PAGE-ADM-10 Collections under Products). */
export type NavChild = {
  readonly label: string;
  readonly route: string;
};

/** One primary destination: a label, its route-map route, and its optional badge key. */
export type NavDestination = {
  readonly label: string;
  readonly route: string;
  readonly badgeKey?: BadgeKey;
  /** Documented children reachable FROM this destination, not from the bottom bar (ADM). */
  readonly children?: readonly NavChild[];
};

/**
 * The ELEVEN §10.2.2 primary destinations, in the exact order the PRD prints them. `Customers`,
 * `Marketing` and `Content` carry no badge; the other eight do. `Collections` is Products' child.
 */
export const PRIMARY_DESTINATIONS: readonly NavDestination[] = [
  { label: 'Today', route: '/', badgeKey: 'needsYouNow' },
  { label: 'Orders', route: '/orders', badgeKey: 'ordersNeedingAction' },
  {
    label: 'Products',
    route: '/products',
    badgeKey: 'needsWork',
    children: [{ label: 'Collections', route: '/collections' }],
  },
  { label: 'Inventory', route: '/inventory', badgeKey: 'lowStock' },
  { label: 'Commissions', route: '/commissions', badgeKey: 'pastSla' },
  { label: 'Enquiries', route: '/enquiries', badgeKey: 'unanswered' },
  { label: 'Customers', route: '/customers' },
  { label: 'Reviews', route: '/reviews', badgeKey: 'pending' },
  { label: 'Marketing', route: '/marketing' },
  { label: 'Content', route: '/content' },
  { label: 'Media', route: '/media', badgeKey: 'missingAlt' },
];

/**
 * The *(More)* rows §10.2.2 lists after the eleven — the secondary destinations. None carries a
 * badge in the PRD, so none carries one here. They appear in the left rail (≥ bp.lg) and inside
 * the More sheet (< bp.lg), never in the bottom bar.
 */
export const MORE_DESTINATIONS: readonly NavDestination[] = [
  { label: 'Analytics', route: '/analytics' },
  { label: 'Reports', route: '/reports' },
  { label: 'Production', route: '/production' },
  { label: 'Returns', route: '/returns' },
  { label: 'Taxonomy', route: '/taxonomy' },
  { label: 'Search settings', route: '/settings/search' },
  { label: 'Settings', route: '/settings' },
  // Phase 34f — the owner's own identity (name, town, email, WhatsApp, Instagram, portrait,
  // postal address). A sub-page of Settings, named here so the ONE nav source reaches it and the
  // ADM-148 no-orphan crawl is satisfied. 40a extends the /settings index with its ops sub-pages.
  { label: 'Studio profile', route: '/settings/profile' },
  { label: 'Audit log', route: '/audit' },
  { label: 'Recently deleted', route: '/deleted' },
];

/**
 * The FIVE routes the < bp.lg bottom bar shows, in the thumb zone: Today · Orders · Products ·
 * Commissions · More. The first four are `PRIMARY_DESTINATIONS`; the fifth is the More trigger,
 * which is not a destination (it opens the sheet), so it is named here rather than routed.
 */
export const BOTTOM_BAR_ROUTES: readonly string[] = ['/', '/orders', '/products', '/commissions'];

/** The More trigger's visible label. Not a route — it opens the full-height sheet. */
export const MORE_LABEL = 'More';

/**
 * Everything the More sheet holds: every primary destination NOT in the bottom bar, then the
 * *(More)* rows. Derived from the two lists above so the sheet can never fall out of step with
 * them — a destination added to `PRIMARY_DESTINATIONS` shows up here automatically.
 */
export const MORE_SHEET_DESTINATIONS: readonly NavDestination[] = [
  ...PRIMARY_DESTINATIONS.filter((destination) => !BOTTOM_BAR_ROUTES.includes(destination.route)),
  ...MORE_DESTINATIONS,
];

/** The four primary destinations the bottom bar shows, resolved to their full records. */
export const BOTTOM_BAR_DESTINATIONS: readonly NavDestination[] = PRIMARY_DESTINATIONS.filter(
  (destination) => BOTTOM_BAR_ROUTES.includes(destination.route),
);

/** The left rail (≥ bp.lg) shows every destination, same order: the eleven, then the More rows. */
export const RAIL_DESTINATIONS: readonly NavDestination[] = [
  ...PRIMARY_DESTINATIONS,
  ...MORE_DESTINATIONS,
];

/**
 * The badge value a destination renders, keyed by `badgeKey`. **In 34a every value is
 * `undefined`**, and an `undefined` badge renders the literal `—` (see `console-nav`). 34b passes
 * a real map computed once from the dashboard repository; nothing here computes a count.
 */
export type BadgeValues = Partial<Record<BadgeKey, string>>;

/** What a badge shows when its value is not yet known — ALWAYS this, NEVER `0` (ADM-124). */
export const EMPTY_BADGE = '—';
