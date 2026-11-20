import {
  buildCardImageSrcSet,
  buildCardImageUrl,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import type { AvailabilityView, HomeModuleView, HomeSpotlight, Media } from '@repo/core';
import { CTA_COPY, formatMoney, resolveAvailability } from '@repo/core';
import { homeRepository } from '@repo/db/repositories/home';
import { settingsRepository } from '@repo/db/repositories/settings';
import { Badge, cn, Container, EnquiryCta, ImageFrame } from '@repo/ui';

import { env } from '../../../../env';
import { reportHomeModuleFailure } from '../../../../lib/observability';

/**
 * The ONE_OF_A_KIND_SPOTLIGHT module (phase 13b §2.2, §5.1.1 module 4). ONE Product: the hero
 * image, one `TEXTURE_MACRO` shot, the honest flaw caption (`Piece.uniqueNotes`), the
 * `pieceCode`, the hours to make, and the LIVE price/availability read from Postgres (DM-10).
 *
 * The spotlight is chosen by the CMS `productId` when set, else the newest unsold
 * `ONE_OF_A_KIND`, else the MOST RECENTLY SOLD one-of-one rendered HONESTLY — a 40 % scrim, the
 * price struck but still visible, canon §5.2's `This one found a home in {Month Year}.` line, and
 * — in M1 (RELEASE-PLAN deviation D1) — a single ENQUIRY CTA to the contact page carrying the
 * piece (the dead `/commissions/request` + `/waitlist` links are gone). There is ZERO add-to-cart
 * affordance in the DOM in ANY branch (AC-HOME-03): the live branch's CTA is a LINK to the PDP.
 *
 * No one-of-one at all ⇒ the module is omitted (§2.2). A Postgres failure omits the module and
 * `/` still returns 200 (§2.3).
 *
 * The availability badge and the sold sub-line reuse phase 9's projection VERBATIM
 * (`resolveAvailability` → the same `BADGE_COPY` strings the PDP renders), so the two surfaces
 * can never disagree.
 */
const CLOUD = env.CLOUDINARY_CLOUD_NAME;
const SPOTLIGHT_IMAGE_SIZES = '(min-width: 1024px) 40vw, 100vw';
const SPOTLIGHT_FALLBACK_WIDTH = 640;
const TEXTURE_IMAGE_SIZES = '(min-width: 1024px) 20vw, 50vw';

/**
 * A spotlight image in its exact aspect box. Phase 15e: ONE image component — the designed motif
 * behind the image is both the placeholder and the failure state, and the box is reserved by the
 * frame, so an unconfigured DAM changes nothing about the module's layout.
 */
function SpotlightImage({
  media,
  sizes,
  className,
  sold,
}: {
  readonly media: Media;
  readonly sizes: string;
  readonly className: string;
  readonly sold?: boolean;
}) {
  const source = isCloudinaryConfigured(CLOUD)
    ? {
        src: buildCardImageUrl({
          cloudName: CLOUD,
          publicId: media.cloudinaryPublicId,
          width: SPOTLIGHT_FALLBACK_WIDTH,
        }),
        srcSet: buildCardImageSrcSet({ cloudName: CLOUD, publicId: media.cloudinaryPublicId }),
        sizes,
        alt: media.altText,
        width: media.width,
        height: media.height,
      }
    : null;
  return (
    <ImageFrame
      source={source}
      seed={media.id}
      frameClassName={className}
      imageClassName="ui-home-spotlight__img"
      // The master's own shape, as a ratio CLASS (the CSP drops inline style attributes).
      ratio={`${String(media.width)} / ${String(media.height)}`}
      loading="lazy"
      decoding="async"
    >
      {sold === true && <span aria-hidden="true" className="ui-home-spotlight__scrim" />}
    </ImageFrame>
  );
}

export async function SpotlightModule({ module }: { readonly module: HomeModuleView }) {
  let spotlight: HomeSpotlight | null = null;
  try {
    spotlight = await homeRepository.getHomeSpotlight(module.productId ?? null);
  } catch (error) {
    reportHomeModuleFailure('ONE_OF_A_KIND_SPOTLIGHT', error);
    return null;
  }
  if (spotlight === null) return null;

  // D1 — the enquiry CTA's optional `wa.me` link; a missing Setting (or a throwing read) simply
  // omits WhatsApp and the module still renders with its contact-page link.
  const whatsappNumber = await settingsRepository
    .getContactSettings()
    .then((settings) => settings.whatsappNumber)
    .catch(() => null);

  // Phase 9's projection, reused verbatim: the badge and the sold sub-line are the same strings
  // the PDP renders (from `BADGE_COPY`, never retyped here — the copy-lint enforces that). An
  // unsold piece carries its one-of-a-kind badge; a sold one carries the sold badge and the
  // "found a home" line. `today` is read here and injected — core/ never touches a clock.
  const availability: AvailabilityView = resolveAvailability({
    availabilityType: spotlight.availabilityType,
    quantity: spotlight.isSold ? 0 : 1,
    reservedQuantity: 0,
    batchSize: null,
    edition: null,
    capacity: null,
    releaseDate: null,
    soldAt: spotlight.soldAt,
    today: new Date(),
  });

  const priceLabel = formatMoney(spotlight.price);

  return (
    <section
      className="ui-home-module ui-home-section"
      data-reveal=""
      aria-labelledby="home-spotlight-heading"
    >
      <Container width="content">
        <div className="ui-home-spotlight">
          <div className="ui-home-spotlight__figure">
            <SpotlightImage
              media={spotlight.heroMedia}
              sizes={SPOTLIGHT_IMAGE_SIZES}
              className="ui-home-spotlight__hero"
              sold={spotlight.isSold}
            />
            {spotlight.textureMacroMedia !== null && (
              <SpotlightImage
                media={spotlight.textureMacroMedia}
                sizes={TEXTURE_IMAGE_SIZES}
                className="ui-home-spotlight__texture"
              />
            )}
          </div>

          <div className="ui-home-spotlight__body">
            <span className="ui-home-spotlight__badge">
              <Badge variant={spotlight.isSold ? 'sold' : 'one-of-one'}>{availability.badge}</Badge>
            </span>
            <h2
              id="home-spotlight-heading"
              className="font-display text-heading-l text-ink-primary"
            >
              {module.headline ?? spotlight.title}
            </h2>

            <p className="ui-home-spotlight__price">
              <span className={cn('ui-price', spotlight.isSold && 'ui-price--struck')}>
                <span className="ui-price__amount">{priceLabel}</span>
              </span>
            </p>

            {availability.subLine !== null && (
              <p className="text-body-m text-ink-secondary">{availability.subLine}</p>
            )}

            {/* The honest flaw (NN-10): we photograph it and we say it. Omitted when the object
                records none — never a placeholder. */}
            {spotlight.uniqueNotes !== null && (
              <p className="text-body-m text-ink-secondary">{spotlight.uniqueNotes}</p>
            )}

            <dl className="ui-home-spotlight__facts text-body-s text-ink-muted">
              {spotlight.pieceCode !== null && (
                <div className="ui-home-spotlight__fact">
                  <dt>Piece</dt>
                  <dd>{spotlight.pieceCode}</dd>
                </div>
              )}
              {spotlight.hoursToMake !== null && (
                <div className="ui-home-spotlight__fact">
                  <dt>Hours to make</dt>
                  <dd>{spotlight.hoursToMake}</dd>
                </div>
              )}
            </dl>

            {spotlight.isSold ? (
              // The sold recovery — one enquiry CTA to the contact page (D1). NO add-to-cart, no
              // dead commission/waitlist route anywhere in the DOM.
              <div className="ui-home-spotlight__ctas">
                <EnquiryCta
                  slug={spotlight.slug}
                  label={CTA_COPY.ENQUIRE}
                  whatsappNumber={whatsappNumber}
                  buttonClassName="ui-button ui-button--primary ui-button--lg"
                />
              </div>
            ) : (
              <div className="ui-home-spotlight__ctas">
                <a
                  href={`/products/${spotlight.slug}`}
                  className="ui-button ui-button--primary ui-button--lg"
                >
                  <span className="ui-button__label">See this piece</span>
                </a>
              </div>
            )}
          </div>
        </div>
      </Container>
    </section>
  );
}
