/**
 * core/console — the pure, framework-free console domain (phase 34b).
 *
 * REACHABLE ONLY VIA THE `"./console"` SUBPATH: `import { … } from '@repo/core/console'`. Like
 * `core/access` and `core/authz`, it is DELIBERATELY ABSENT from the core barrel
 * (`packages/core/src/index.ts`): a storefront file that writes `import … from '@repo/core'` must
 * never pull the console's row keys and copy into the PUBLIC bundle.
 */

export {
  labelFor,
  orderNeedsYouNow,
  sparklineGeometry,
  studioDaysLabel,
  TODAY_ROW_ORDER,
  TODAY_VIEW_HREF,
  undoAffordanceFor,
  type SparklineGeometry,
  type SparklinePoint2D,
  type TodayRow,
  type TodayRowKey,
  type UndoAffordance,
} from './today';
