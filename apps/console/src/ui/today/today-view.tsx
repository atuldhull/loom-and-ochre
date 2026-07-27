import Link from 'next/link';

import {
  sparklineGeometry,
  studioDaysLabel,
  type SparklineGeometry,
  type TodayRow,
} from '@repo/core/console';
import { formatMoney, money } from '@repo/core';

import type {
  CardResult,
  TodayActivityRow,
  TodayCards,
  TodayView as TodayViewData,
} from '../../server/console-dashboard';

import { UndoButton } from './undo-button';

/**
 * TodayView — the six §5.2.3 sections, in order (phase 34c §2.1–§2.7; PAGE-ADM-03).
 *
 * **PURE and SERVER-RENDERED.** It takes the payload `resolveTodayView` already computed and turns
 * it into markup — no data fetch, no clock, no `Number(` on a money value. The only client JS on
 * the route is `UndoButton` (§2.6, the one mutating control). The sparkline is HAND-DRAWN inline
 * SVG with a `<table>` equivalent, so there is NO chart library in the module graph (PERF-ADM-04).
 *
 * **The System strip is NOT re-implemented here.** §2.2 says "reuse `console-banners.tsx` — do not
 * write a second banner"; the `(console)` layout already renders `ConsoleShellBanners`, which calls
 * `getDependencyHealth()` and lays out one honest line per failing dependency plus the offline
 * stamp, ABOVE this page body. That IS the System strip, first in the §5.2.3 order.
 *
 * Money is rendered, never computed: a `bigint` in minor units + its currency, formatted ONCE with
 * `formatMoney`. Zero is `₹0`; unknown (a card that could not load) is `—` (ADM-124).
 */

/** The plain-English §10.4 definitions each card carries one tap away (ADM-123). */
const ORDERS_TODAY_DEFINITION =
  'Orders placed today, in Indian time — not drafts, and not ones cancelled the same day.';
const CAPTURED_TODAY_DEFINITION = 'Cash in, minus refunds — today, in Indian time.';
const SPARKLINE_DEFINITION = 'Money captured each day for the last fourteen days.';

const FAILED_CARD_COPY = "This didn't load.";

/** A ledger action id → a short, honest line ("VariantPrice · Update price"). Display only. */
function describeActivity(row: TodayActivityRow): string {
  const verb = row.action.includes('.') ? row.action.slice(row.action.indexOf('.') + 1) : row.action;
  const words = verb
    .replace(/([A-Z])/g, ' $1')
    .trim()
    .toLowerCase();
  const sentence = words.length === 0 ? row.action : words.charAt(0).toUpperCase() + words.slice(1);
  return `${row.entityType} · ${sentence}`;
}

/** A card that failed to load says so, alone, and offers a reload — the rest of the page works. */
function CardFailed({ label }: { readonly label: string }) {
  return (
    <p className="today-card__failed" role="status">
      {FAILED_CARD_COPY}{' '}
      <a className="today-inline-link" href="/">
        Retry
      </a>
      <span className="console-sr-only"> — {label}</span>
    </p>
  );
}

function OrdersTodayCard({ result }: { readonly result: CardResult<{ readonly count: number }> }) {
  return (
    <section className="today-card" aria-labelledby="card-orders-h">
      <h3 className="today-card__title" id="card-orders-h">
        Orders today
      </h3>
      {result.ok ? (
        <p className="today-card__value today-num">{result.value.count}</p>
      ) : (
        <CardFailed label="Orders today" />
      )}
      <details className="today-card__def">
        <summary className="today-card__def-summary">What this counts</summary>
        <p className="today-card__def-body">{ORDERS_TODAY_DEFINITION}</p>
      </details>
    </section>
  );
}

function CapturedTodayCard({
  result,
}: {
  readonly result: CardResult<{ readonly capturedMinor: bigint; readonly notConvertedCount: number }>;
}) {
  return (
    <section className="today-card" aria-labelledby="card-captured-h">
      <h3 className="today-card__title" id="card-captured-h">
        Captured today
      </h3>
      {result.ok ? (
        <>
          {/* Rendered ONCE, at the boundary, tabular — never a float (DM-01). */}
          <p className="today-card__value today-num">
            {formatMoney(money(result.value.capturedMinor, 'INR'))}
          </p>
          {result.value.notConvertedCount > 0 && (
            <p className="today-card__footnote">
              {result.value.notConvertedCount === 1
                ? '1 payment is not converted yet.'
                : `${String(result.value.notConvertedCount)} payments are not converted yet.`}
            </p>
          )}
        </>
      ) : (
        <CardFailed label="Captured today" />
      )}
      <details className="today-card__def">
        <summary className="today-card__def-summary">What this means</summary>
        <p className="today-card__def-body">{CAPTURED_TODAY_DEFINITION}</p>
      </details>
    </section>
  );
}

/** The hand-drawn 14-day sparkline (SVG) + its screen-reader `<table>` equivalent (§2.4, A11Y). */
function Sparkline({
  result,
}: {
  readonly result: CardResult<readonly { readonly date: string; readonly capturedMinor: bigint }[]>;
}) {
  return (
    <section className="today-card today-card--wide" aria-labelledby="card-spark-h">
      <h3 className="today-card__title" id="card-spark-h">
        Last 14 days
      </h3>
      {result.ok ? (
        <SparklineFigure series={result.value} />
      ) : (
        <CardFailed label="Last 14 days" />
      )}
      <details className="today-card__def">
        <summary className="today-card__def-summary">What this shows</summary>
        <p className="today-card__def-body">{SPARKLINE_DEFINITION}</p>
      </details>
    </section>
  );
}

function SparklineFigure({
  series,
}: {
  readonly series: readonly { readonly date: string; readonly capturedMinor: bigint }[];
}) {
  const geometry: SparklineGeometry = sparklineGeometry(series);
  return (
    <figure className="today-spark" role="group" aria-label="Money captured each day for 14 days">
      {/* Decorative: the numbers live in the table below, so the SVG itself is hidden from AT. */}
      <svg
        className="today-spark__svg"
        viewBox={`0 0 ${String(geometry.width)} ${String(geometry.height)}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        <polyline
          className="today-spark__line"
          points={geometry.polyline}
          fill="none"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {/* The screen-reader equivalent. The sr-only wrapper is a DIV (a table ignores width:1px and
          would overflow); the div clips it out of the layout entirely. */}
      <div className="console-sr-only">
        <table className="today-spark__table">
          <caption>Money captured each day for the last fourteen days</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Captured</th>
            </tr>
          </thead>
          <tbody>
            {series.map((point) => (
              <tr key={point.date}>
                <th scope="row">{point.date}</th>
                <td className="today-num">{formatMoney(money(point.capturedMinor, 'INR'))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

/** One "Needs you now" row: a ≥44px tap target to the pre-filtered view that produced the count. */
function NeedsYouNowRow({ row }: { readonly row: TodayRow }) {
  return (
    <li className="today-triage__item">
      <Link className="today-triage__link" href={row.href}>
        {row.hasChargeback && <span className="today-triage__flag">Chargeback</span>}
        <span className="today-triage__label">{row.label}</span>
      </Link>
    </li>
  );
}

function TodayCardsGrid({ cards }: { readonly cards: TodayCards }) {
  return (
    <div className="today-cards">
      <OrdersTodayCard result={cards.ordersToday} />
      <CapturedTodayCard result={cards.capturedToday} />
      <Sparkline result={cards.sparkline} />
    </div>
  );
}

/** The whole page failed, or the gate refused: orders and products are safe, and reachable. */
function WholePageFailed() {
  return (
    <section className="today-whole-failure" aria-labelledby="today-failure-h">
      <h1 className="today-failure__title" id="today-failure-h">
        Today could not load. Your orders and products are safe.
      </h1>
      <p>
        <a className="today-inline-link" href="/">
          Retry
        </a>
      </p>
      <nav className="today-failure__links" aria-label="Go to your work">
        <Link className="today-inline-link" href="/orders">
          Orders
        </Link>
        <Link className="today-inline-link" href="/products">
          Products
        </Link>
      </nav>
    </section>
  );
}

/** A brand-new shop with nothing listed — one door, no other section (§2.7). */
function BrandNewShop() {
  return (
    <section className="today-empty-shop" aria-labelledby="today-empty-h">
      <h1 className="today-empty__title" id="today-empty-h">
        You have not listed anything yet.
      </h1>
      <Link className="today-add-piece today-add-piece--inline" href="/products/new">
        Add your first piece
      </Link>
    </section>
  );
}

export function TodayView({ view }: { readonly view: TodayViewData }) {
  if (view.kind === 'denied' || view.allFailed) return <WholePageFailed />;
  if (!view.hasAnyProduct) return <BrandNewShop />;

  const { needsYouNow, cards, studio, lowStock, recentActivity } = view;

  return (
    <div className="today">
      {/* One h1 for the screen (the visible section headings are h2). */}
      <h1 className="console-sr-only">Today</h1>
      {/* 1 · Needs you now — first in the thumb zone; zero rows already hidden (§2.3, AC-03.2). */}
      <section className="today-section" aria-labelledby="needs-you-now-h">
        <h2 className="today-section__title" id="needs-you-now-h">
          Needs you now
        </h2>
        {needsYouNow.length === 0 ? (
          <p className="today-clear" role="status">
            Nothing needs you. The studio is clear.
          </p>
        ) : (
          <ul className="today-triage">
            {needsYouNow.map((row) => (
              <NeedsYouNowRow key={row.key} row={row} />
            ))}
          </ul>
        )}
      </section>

      {/* 2 · Today — the day's cards (Orders today · Captured today · the 14-day sparkline). */}
      <section className="today-section" aria-labelledby="today-cards-h">
        <h2 className="today-section__title" id="today-cards-h">
          Today
        </h2>
        <TodayCardsGrid cards={cards} />
      </section>

      {/* 3 · The studio — what to make today, in queuePosition order (FR-ADMIN-032). */}
      <section className="today-section" aria-labelledby="studio-h">
        <h2 className="today-section__title" id="studio-h">
          The studio
        </h2>
        {!studio.ok ? (
          <CardFailed label="The studio" />
        ) : studio.value.length === 0 ? (
          <p className="today-muted">Nothing is in production right now.</p>
        ) : (
          <ul className="today-studio">
            {studio.value.map((entry, index) => {
              const overdue = entry.daysRemaining !== null && entry.daysRemaining < 0;
              const key = entry.orderNumber ?? `commission-${String(index)}`;
              const body = (
                <>
                  <span className="today-studio__piece">{entry.title}</span>
                  <span className="today-studio__meta">
                    {entry.customerFirstName ?? 'A guest'}
                    {entry.promisedShipDate !== null && ` · ships ${entry.promisedShipDate}`}
                    {' · '}
                    <span
                      className={
                        overdue ? 'today-studio__days today-studio__days--overdue' : 'today-studio__days'
                      }
                    >
                      {studioDaysLabel(entry.daysRemaining)}
                    </span>
                  </span>
                </>
              );
              return (
                <li className="today-studio__item" key={key}>
                  {entry.orderNumber !== null ? (
                    <Link className="today-studio__link" href={`/orders/${entry.orderNumber}`}>
                      {body}
                    </Link>
                  ) : (
                    <span className="today-studio__link today-studio__link--static">{body}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 4 · Nearly gone — DASH-10; never a one-of-a-kind (that is "one", not "nearly gone"). */}
      <section className="today-section" aria-labelledby="nearly-gone-h">
        <h2 className="today-section__title" id="nearly-gone-h">
          Nearly gone
        </h2>
        {lowStock === null ? (
          <CardFailed label="Nearly gone" />
        ) : lowStock === 0 ? (
          <p className="today-muted">Nothing is running low.</p>
        ) : (
          <Link className="today-triage__link today-nearly__link" href="/inventory?view=low-stock">
            <span className="today-triage__label">
              {lowStock === 1 ? '1 piece is nearly gone' : `${String(lowStock)} pieces are nearly gone`}
            </span>
          </Link>
        )}
      </section>

      {/* 5 · Recent activity — the AuditLog, with the ADM-003 undo boundary decided server-side. */}
      <section className="today-section" aria-labelledby="recent-h">
        <h2 className="today-section__title" id="recent-h">
          Recent activity
        </h2>
        {!recentActivity.ok ? (
          <CardFailed label="Recent activity" />
        ) : recentActivity.value.length === 0 ? (
          <p className="today-muted">Nothing has happened yet.</p>
        ) : (
          <ul className="today-activity">
            {recentActivity.value.map((row) => (
              <li className="today-activity__item" key={row.id}>
                <span className="today-activity__what">{describeActivity(row)}</span>
                <time className="today-activity__when" dateTime={row.at}>
                  {row.at.slice(0, 10)}
                </time>
                {row.undo === 'undo' && <UndoButton auditId={row.id} />}
                {row.undo === 'audit-link' && (
                  <Link className="today-inline-link today-activity__undo" href="/audit">
                    Undo in the audit log
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
        <Link className="today-inline-link today-activity__all" href="/audit">
          See all activity
        </Link>
      </section>

      {/* The sticky primary action in the thumb zone (NFR-ADM-02). */}
      <Link className="today-add-piece" href="/products/new">
        Add a piece
      </Link>
    </div>
  );
}
