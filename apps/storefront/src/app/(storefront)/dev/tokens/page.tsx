import { BADGE_COPY, fillCopy } from '@repo/core';
import {
  Badge,
  BADGE_VARIANTS,
  breakpointTokens,
  Button,
  colorTokens,
  Container,
  containerTokens,
  contrastRatio,
  easeTokens,
  elevationTokens,
  Field,
  fontTokens,
  formatRatio,
  Link,
  LINK_VARIANTS,
  motionTokens,
  Price,
  radiusTokens,
  responsiveTokens,
  spaceTokens,
  typeTokens,
  VisuallyHidden,
} from '@repo/ui';
import { money } from '@repo/core';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { env } from '../../../../env';

/**
 * The token gallery.
 *
 * The route is `/dev/tokens`. **Not `/_dev/tokens`** — a leading underscore makes an App Router
 * *private folder*, opted out of routing entirely, so `app/_dev/tokens/page.tsx` produces no route
 * at all and 404s in development too.
 *
 * It renders every token in `tokens.ts` and every primitive in every variant, in the states that
 * can be rendered statically: default, disabled (with its reason), loading, error. Hover, active
 * and focus-visible are not statically renderable and are not faked here — they are covered by the
 * manual keyboard pass. Building a state-forcing harness would be building a second component
 * library to test the first one.
 *
 * `notFound()` in production. `noindex`.
 */
export const metadata: Metadata = {
  title: 'Design tokens',
  robots: { index: false, follow: false },
};

const SAMPLE_PRICE = money(840000n, 'INR');
const SAMPLE_PRICE_HIGH = money(1200000n, 'INR');
const SAMPLE_PRICE_PAISE = money(840050n, 'INR');

export default function TokensPage() {
  // Read NODE_ENV through the Zod-parsed `env`, never the raw environment at a call site (canon §8).
  if (env.NODE_ENV === 'production') notFound();

  return (
    <Container width="wide" className="flex flex-col gap-24 py-16">
      <header className="flex flex-col gap-4">
        <h1 className="font-display text-display-l">Design tokens</h1>
        <p className="text-body-m text-ink-secondary">
          Every value below comes from canon §9, through <code>tokens.ts</code>. Nothing on this
          page is written by hand. If a swatch here is wrong, the token is wrong.
        </p>
      </header>

      {/* ---------------------------------------------------------------------------- Colour -- */}
      <section className="flex flex-col gap-6" aria-labelledby="colour">
        <h2 className="font-display text-heading-l" id="colour">
          Colour
        </h2>
        <p className="text-body-s text-ink-secondary">
          Contrast is computed against <code>color.surface.page</code> with the WCAG relative
          luminance formula. 4.5:1 is the floor for text; 3:1 for a boundary or a focus ring.
        </p>

        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(colorTokens).map(([name, value]) => {
            // scrim.sold is an rgba() over an unknown photograph — there is no ratio to compute,
            // and FR-DS-004 is precisely that no text ever sits on it.
            const isTranslucent = value.startsWith('rgba');
            const ratio = isTranslucent ? null : contrastRatio(value, colorTokens['surface-page']);

            return (
              <li
                key={name}
                className="flex items-center gap-4 rounded-sm border border-line-hairline p-4"
              >
                <span
                  className="block h-12 w-12 flex-none rounded-xs border border-line-strong"
                  style={{ backgroundColor: `var(--color-${name})` }}
                  aria-hidden="true"
                />
                <span className="flex flex-col gap-1">
                  <code className="text-body-s">color.{name.replace(/-/g, '.')}</code>
                  <span className="text-body-s text-ink-muted">{value}</span>
                  <span className="text-body-s text-ink-secondary">
                    {ratio === null ? 'Translucent — no ratio' : `${formatRatio(ratio)} on page`}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {/* ------------------------------------------------------------------------------ Type -- */}
      <section className="flex flex-col gap-6" aria-labelledby="type">
        <h2 className="font-display text-heading-l" id="type">
          Type
        </h2>
        <ul className="flex flex-col gap-2">
          {Object.entries(fontTokens).map(([name, value]) => (
            <li key={name} className="text-body-s text-ink-secondary">
              <code>font.{name}</code> — {value}
            </li>
          ))}
        </ul>

        <ul className="flex flex-col gap-8">
          {Object.entries(typeTokens).map(([name, step]) => (
            <li key={name} className="flex flex-col gap-2">
              <code className="text-body-s text-ink-muted">type.{name.replace(/-/g, '.')}</code>
              <span
                style={{
                  fontFamily: `var(--type-${name}-family)`,
                  fontSize: `var(--type-${name}-size)`,
                  fontWeight: `var(--type-${name}-weight)`,
                  lineHeight: `var(--type-${name}-line)`,
                  letterSpacing: `var(--type-${name}-tracking)`,
                }}
              >
                Indigo Fields No. 7 — ₹1,20,000
              </span>
              <span className="text-body-s text-ink-secondary">
                {step.size} / {step.line} · {step.weight} · {step.tracking}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* --------------------------------------------------------------------------- Spacing -- */}
      <section className="flex flex-col gap-6" aria-labelledby="spacing">
        <h2 className="font-display text-heading-l" id="spacing">
          Spacing
        </h2>
        <ul className="flex flex-col gap-3">
          {Object.entries(spaceTokens).map(([name, value]) => (
            <li key={name} className="flex items-center gap-4">
              <code className="w-24 flex-none text-body-s text-ink-muted">space.{name}</code>
              <span
                className="block h-4 bg-accent-wash"
                style={{ width: `var(--space-${name})` }}
                aria-hidden="true"
              />
              <span className="text-body-s text-ink-secondary">{value}</span>
            </li>
          ))}
        </ul>

        <h3 className="font-display text-heading-m">Responsive scalars</h3>
        <ul className="flex flex-col gap-2">
          {Object.entries(responsiveTokens).map(([name, value]) => (
            <li key={name} className="text-body-s text-ink-secondary">
              <code>{name}</code> — {value.base} below md · {value.md} at md · {value.lg} at lg
            </li>
          ))}
        </ul>
      </section>

      {/* ---------------------------------------------------------------- Radius / elevation -- */}
      <section className="flex flex-col gap-6" aria-labelledby="radius">
        <h2 className="font-display text-heading-l" id="radius">
          Radius
        </h2>
        <ul className="flex flex-wrap gap-6">
          {Object.entries(radiusTokens).map(([name, value]) => (
            <li key={name} className="flex flex-col gap-2">
              <span
                className="block h-20 w-20 bg-surface-sunken"
                style={{ borderRadius: `var(--radius-${name})` }}
                aria-hidden="true"
              />
              <code className="text-body-s text-ink-muted">radius.{name}</code>
              <span className="text-body-s text-ink-secondary">{value}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-6" aria-labelledby="elevation">
        <h2 className="font-display text-heading-l" id="elevation">
          Elevation
        </h2>
        <p className="text-body-s text-ink-secondary">
          Cards and product imagery are flat (FR-DS-026). Nothing lifts on hover, ever.
        </p>
        <ul className="flex flex-wrap gap-8">
          {Object.entries(elevationTokens).map(([name, value]) => (
            <li key={name} className="flex flex-col gap-2">
              <span
                className="block h-20 w-32 rounded-sm bg-surface-page"
                style={{ boxShadow: `var(--elevation-${name})` }}
                aria-hidden="true"
              />
              <code className="text-body-s text-ink-muted">elevation.{name}</code>
              <span className="text-body-s text-ink-secondary">{value}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* ---------------------------------------------------------------------------- Motion -- */}
      <section className="flex flex-col gap-6" aria-labelledby="motion">
        <h2 className="font-display text-heading-l" id="motion">
          Motion
        </h2>
        <ul className="flex flex-col gap-2">
          {Object.entries(motionTokens).map(([name, value]) => (
            <li key={name} className="flex items-center gap-4">
              <code className="w-32 flex-none text-body-s text-ink-muted">motion.{name}</code>
              <span
                className="block h-2 bg-ink-primary"
                style={{ width: `calc(var(--motion-${name}) / 2)` }}
                aria-hidden="true"
              />
              <span className="text-body-s text-ink-secondary">{value}</span>
            </li>
          ))}
        </ul>

        <ul className="flex flex-col gap-2">
          {Object.entries(easeTokens).map(([name, value]) => (
            <li key={name} className="text-body-s text-ink-secondary">
              <code>ease.{name}</code> — {value}
            </li>
          ))}
        </ul>
      </section>

      {/* ------------------------------------------------------ Breakpoints and containers ---- */}
      <section className="flex flex-col gap-6" aria-labelledby="layout">
        <h2 className="font-display text-heading-l" id="layout">
          Breakpoints and containers
        </h2>
        <ul className="flex flex-col gap-2">
          {Object.entries(breakpointTokens).map(([name, value]) => (
            <li key={name} className="text-body-s text-ink-secondary">
              <code>bp.{name}</code> — {value}
            </li>
          ))}
        </ul>
        <ul className="flex flex-col gap-2">
          {Object.entries(containerTokens).map(([name, value]) => (
            <li key={name} className="text-body-s text-ink-secondary">
              <code>container.{name}</code> — {value}
            </li>
          ))}
        </ul>
      </section>

      {/* ------------------------------------------------------------------------ Primitives -- */}
      <section className="flex flex-col gap-8" aria-labelledby="primitives">
        <h2 className="font-display text-heading-l" id="primitives">
          Primitives
        </h2>

        <div className="flex flex-col gap-4">
          <h3 className="font-display text-heading-m">Button</h3>
          <p className="text-body-s text-ink-secondary">
            <code>primary</code> is ink, never accent (FR-DS-001). <code>destructive</code> is
            admin-origin only and never appears on the storefront (FR-DS-047) — it is rendered here
            and nowhere else.
          </p>
          <div className="flex flex-wrap items-start gap-3">
            <Button variant="primary" size="lg">
              Add to cart
            </Button>
            <Button variant="primary" size="md">
              Add to cart
            </Button>
            <Button variant="primary" size="sm">
              Add to cart
            </Button>
            <Button variant="secondary" size="md">
              Keep shopping
            </Button>
            <Button variant="ghost" size="md">
              Clear all
            </Button>
            <Button variant="destructive" size="md">
              Delete
            </Button>
            <Button variant="icon" size="icon-md" aria-label="Close">
              <VisuallyHidden>Close</VisuallyHidden>
            </Button>
          </div>

          <div className="flex flex-wrap items-start gap-6">
            <Button variant="primary" size="md" loading loadingLabel="Adding…">
              Add to cart
            </Button>
            <Button
              variant="primary"
              size="md"
              id="gallery-disabled-button"
              disabled
              disabledReason="Sold. There is no second one — this piece is one of one."
            >
              Add to cart
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <h3 className="font-display text-heading-m">Badge</h3>
          <div className="flex flex-wrap gap-3">
            {BADGE_VARIANTS.map((variant) => (
              <Badge key={variant} variant={variant}>
                {BADGE_SAMPLE_TEXT[variant]}
              </Badge>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <h3 className="font-display text-heading-m">Price</h3>
          <div className="flex flex-wrap items-center gap-8">
            <Price value={SAMPLE_PRICE} />
            <Price value={SAMPLE_PRICE_PAISE} />
            <Price value={SAMPLE_PRICE} struck />
            <Price value={SAMPLE_PRICE} range={[SAMPLE_PRICE, SAMPLE_PRICE_HIGH]} />
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <h3 className="font-display text-heading-m">Link</h3>
          <ul className="flex flex-col gap-3">
            {LINK_VARIANTS.map((variant) => (
              <li key={variant}>
                <Link href="/shop" variant={variant}>
                  {variant}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-6">
          <h3 className="font-display text-heading-m">Field</h3>
          <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
            <Field
              id="gallery-field-default"
              label="Email"
              hint="We'll only use this to send your order updates."
              required
            >
              <input
                className="ui-input"
                id="gallery-field-default"
                type="email"
                aria-describedby="gallery-field-default-hint"
              />
            </Field>

            <Field
              id="gallery-field-error"
              label="Email"
              hint="We'll only use this to send your order updates."
              error="That address is missing an @. Check it and try again."
              required
            >
              <input
                className="ui-input"
                id="gallery-field-error"
                type="email"
                aria-invalid="true"
                aria-describedby="gallery-field-error-hint gallery-field-error-error"
              />
            </Field>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <h3 className="font-display text-heading-m">Container</h3>
          <p className="text-body-s text-ink-secondary">
            Rendered structurally — this page is itself a <code>container.wide</code>.
          </p>
        </div>

        <div className="flex flex-col gap-4">
          <h3 className="font-display text-heading-m">VisuallyHidden</h3>
          <p className="text-body-s text-ink-secondary">
            There is a hidden word after this full stop, and a screen reader reads it.
            <VisuallyHidden> Ochre.</VisuallyHidden>
          </p>
        </div>
      </section>
    </Container>
  );
}

/**
 * DOM text is sentence case; the uppercase is CSS (FR-DS-013). The availability strings come
 * from `core/catalog/badge.ts`'s frozen BADGE_COPY — the ONE home of badge copy (phase 9b
 * §2.3: a literal badge string in app/ fails the copy-lint).
 */
const BADGE_SAMPLE_TEXT: Readonly<Record<string, string>> = {
  'one-of-one': BADGE_COPY.badge.ONE_OF_ONE,
  edition: fillCopy(BADGE_COPY.badge.EDITION_OF, { editionSize: '12', editionNumber: '7' }),
  'small-batch': fillCopy(BADGE_COPY.badge.SMALL_BATCH_COUNT, { available: '4', batchSize: '12' }),
  'made-to-order': BADGE_COPY.badge.MADE_TO_ORDER,
  'pre-order': fillCopy(BADGE_COPY.badge.PRE_ORDER, { date: '14 Aug' }),
  sold: BADGE_COPY.badge.SOLD,
  'verified-purchase': 'Verified purchase',
  'gift-ready': 'Gift-ready',
};
