import {
  createCloudinaryImageUrlBuilder,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import {
  buildStudioJsonLd,
  formatJournalDate,
  JOURNAL_TEASER_COUNT,
  selectJournalTeaser,
  serializeJsonLd,
  type JournalPost,
  type Media,
  type Page,
  type ProcessStill,
  type StudioProfile,
} from '@repo/core';
import { homeRepository } from '@repo/db/repositories/home';
import { settingsRepository } from '@repo/db/repositories/settings';
import { studioRepository, type StudioGrids } from '@repo/db/repositories/studio-repo';
import {
  Breadcrumbs,
  Container,
  ImageFrame,
  JournalCard,
  PortableTextRenderer,
  ProductCard,
  ProductGrid,
  type JournalCardMedia,
  type PortableTextResolvers,
} from '@repo/ui';
import type { Metadata } from 'next';

import { env } from '../../../env';
import { cardHoverSrc, cardMedia } from '../../../lib/card-media';
import { homeImageSlice } from '../../../lib/home/media';
import { loadJournalPosts } from '../../../lib/journal/content';
import { reportStudioGridFailure } from '../../../lib/observability';
import { buildRouteMetadata } from '../_seo/metadata';
import { loadStudioPage } from '../../../lib/studio/content';
import { ProcessStrip, type ProcessStillView } from './_components/process-strip';
import { StudioImage } from './_components/studio-image';
import { StudioPortrait } from './_components/studio-portrait';

/**
 * `/studio` — the Artisan story (phase 14d; PRD §5.1.16 PAGE-017, template `artisan`, FR-BRD-001,
 * FR-BRD-003, §17.11.1/§17.11.8).
 *
 * **`/studio` is PUBLIC, returns 200 and is indexable** (§1.1's adjudicated conflict). Canon §13.2's
 * route table lists it as a public storefront route, `PAGE-017` is a MUST, GATE-35 requires the
 * maker story to exist and FR-BRD-001 requires it to be indexable — so it outranks FR-BRD-003 /
 * GATE-07 / phase 30's `SEC-200` "admin-shaped paths" list, which happens to name it. The
 * byte-identical-404 rule stands UNCHANGED for `/admin`, `/wp-admin`, `/console`, `/dashboard`,
 * `/login` and `/api/admin/*`. Studio **Mode** (canon §13.5) lives on the ADMIN origin at
 * `admin.{BRAND}.com/studio/{path}` — a different origin, so there is no collision. **Phase 30 must
 * drop `/studio` from its `SEC-200` fixture list, and phase 34 must mount the Sanity Studio at
 * `/cms`, NOT `/studio`** (the admin origin's `/studio/*` namespace is reserved for the Mirror).
 *
 * WORDS from Sanity, COMMERCE from Postgres (DM-10). The story — her voice, the process stills, the
 * portrait — is the `PAGE:studio` document, tag-cached under `page:studio` (`loadStudioPage`). Her
 * NAME, her TOWN and the BRAND are never literals: `Setting.artisanName`, `Setting.studioTown` and
 * the `{{BRAND}}` config (D3, NN-07). Every price, availability and count is read LIVE from Postgres
 * per request through `studioRepository` — which is why this route is `force-dynamic`: change a
 * price in `psql`, reload, and the grid changes with no Sanity edit and no revalidation (AC 5).
 *
 * Read-only: no server action, no mutation, no write of any kind (§3).
 */
export const dynamic = 'force-dynamic';

const CURRENCY = env.NEXT_PUBLIC_DEFAULT_CURRENCY;

/** The portrait is full-bleed at 4:5 — one derivative covers every breakpoint (§5.1.16 mobile delta). */
const PORTRAIT_WIDTH = 1280;
const PORTRAIT_HEIGHT = 1600;

/** Process stills sit in a 4:5 strip; 640 covers a mobile card at 2× DPR. */
const STILL_WIDTH = 640;
const STILL_HEIGHT = 800;

/** The signature is a small mark of unknown true ratio — `object-fit: contain` inside a 3:1 box. */
const SIGNATURE_WIDTH = 640;
const SIGNATURE_HEIGHT = 213;

const JOURNAL_IMAGE_SIZES = '(min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw';

/**
 * The ONE Cloudinary URL builder for this route (canon §3 — `ui/` never builds a vendor URL).
 * `null` when the DAM is unconfigured: phase 15e §2.1.2 — a URL that is known to 404 is never
 * handed to an `<img>`; the ImageFrame motif stands in instead.
 */
function imageUrl(publicId: string, width: number): string | null {
  if (!isCloudinaryConfigured(env.CLOUDINARY_CLOUD_NAME)) return null;
  return createCloudinaryImageUrlBuilder({ cloudName: env.CLOUDINARY_CLOUD_NAME }).buildImageUrl({
    publicId,
    // Paintings are the whole launch catalogue (AMENDMENT-02) — colour-critical delivery.
    colourCritical: true,
    preset: 'gallery-main',
    width,
    format: 'jpg',
  });
}

/**
 * The two blocks the shared renderer cannot resolve alone. An `imageBlock` becomes a Cloudinary
 * `<img>`; a `productBlock` renders NOTHING here — the Artisan story's commerce is the LIVE grids
 * below, read from Postgres, and §3 forbids building a second product block on this route. An
 * unknown block already renders nothing and never throws (12D).
 */
const resolvers: PortableTextResolvers = {
  renderImageBlock: ({ mediaId, altText }) => <StudioImage mediaId={mediaId} altText={altText} />,
  renderProductBlock: () => null,
};

/**
 * Her signature, resolved. Decorative in the strict sense — it carries no information the words do
 * not — but it IS a picture of her mark, so it gets real alt text naming what it is, never the
 * brand and never her name alone (NN-03).
 */
function signatureSource(mediaId: string) {
  const src = imageUrl(mediaId, SIGNATURE_WIDTH);
  if (src === null) return null;
  return {
    src,
    alt: 'A signature in ink, written in a single unbroken stroke.',
    width: SIGNATURE_WIDTH,
    height: SIGNATURE_HEIGHT,
  };
}

/** `Setting.instagramHandle` → the one canonical profile URL for the Person `sameAs` (E-1). */
function instagramProfileUrl(handle: string | null): string | null {
  return handle === null ? null : `https://www.instagram.com/${handle}/`;
}

/** Years at the table, derived from a CHECKABLE year (NN-10). Null when the year is absent or absurd. */
function yearsPractising(profile: StudioProfile | null, now: Date): number | null {
  const since = profile?.practisingSinceYear ?? null;
  if (since === null) return null;
  const years = now.getFullYear() - since;
  // A future or implausible year is a data error, not a number to render (AC-ART-02).
  return years > 0 && years < 100 ? years : null;
}

/** The process stills, resolved to server-built URLs. Alt text is the document's, human-written. */
function stillViews(stills: readonly ProcessStill[]): ProcessStillView[] {
  return stills.map((still) => ({
    src: imageUrl(still.mediaId, STILL_WIDTH),
    seed: still.mediaId,
    alt: still.altText,
    width: STILL_WIDTH,
    height: STILL_HEIGHT,
    caption: still.caption,
  }));
}

export async function generateMetadata(): Promise<Metadata> {
  // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
  const brandName = await settingsRepository.brandName();
  const result = await loadStudioPage();
  const page = result.data;
  if (page === null) {
    // Cold degrade → the minimal fallback still needs an honest, indexable title.
    return buildRouteMetadata('/studio', undefined, { title: brandName });
  }
  // FR-BRD-001: the maker story is INDEXABLE on the public origin (§1.1) — and that is the
  // classifier's call now, not this route's (phase 15a §2.2).
  return buildRouteMetadata('/studio', undefined, {
    title: `${page.seoTitle ?? page.title} · ${brandName}`,
    description: page.seoDescription ?? page.dek ?? undefined,
  });
}

/**
 * The minimal honest fallback (canon §13.9, AC 7): Sanity down AND nothing in the last-good cache.
 * HTTP 200, the layout shell, one honest line and a route forward — never a 500, never a blank page.
 * Commerce is unaffected, and the copy says so.
 */
function MinimalFallback() {
  return (
    <Container width="prose" className="py-16">
      <p className="text-body-l text-ink-secondary">
        This page is briefly unavailable while I update it. Everything in the shop still works —
        browse the pieces, and I&apos;ll have the studio story back shortly.
      </p>
      <p className="mt-6 text-body-m">
        <a className="ui-link ui-link--inline" href="/shop">
          Browse the shop
        </a>
      </p>
    </Container>
  );
}

/** Resolve the 3 newest published Journal Posts + their Postgres hero Media (DM-10: bytes are ours). */
async function loadJournalTeaser(): Promise<
  readonly { readonly post: JournalPost; readonly image: JournalCardMedia | null }[]
> {
  try {
    const result = await loadJournalPosts();
    const posts = selectJournalTeaser(result.data ?? [], new Date(), JOURNAL_TEASER_COUNT);
    if (posts.length === 0) return [];
    const heroIds = posts.map((post) => post.heroMediaId).filter((id): id is string => id !== null);
    let mediaById = new Map<string, Media>();
    if (heroIds.length > 0) {
      const rows = await homeRepository.getMediaByIds(heroIds);
      mediaById = new Map(rows.map((media) => [media.id, media] as const));
    }
    return posts.map((post) => {
      const media = post.heroMediaId === null ? undefined : mediaById.get(post.heroMediaId);
      return {
        post,
        image:
          media === undefined ? null : homeImageSlice(media, JOURNAL_IMAGE_SIZES, post.heroAltText),
      };
    });
  } catch {
    // A failed teaser read omits the journal section; the story still renders (§2D / AC 7).
    return [];
  }
}

export default async function StudioPage() {
  const now = new Date();
  const result = await loadStudioPage();

  // Cold outage (Sanity down AND nothing cached) → the minimal fallback, HTTP 200 (AC 7). A warm
  // degrade renders the last-good story with no error shown — the visitor sees the page.
  if (result.data === null) return <MinimalFallback />;
  const page: Page = result.data;
  const profile = page.studioProfile;

  // NN-07 / D3: her name, her town and her Instagram are Setting rows, never literals. A Setting
  // read failure degrades that one line, never the page.
  const [artisanName, studioTown, instagramHandle, brandName] = await Promise.all([
    settingsRepository.getArtisanName().catch(() => null),
    settingsRepository.getStudioTown().catch(() => null),
    settingsRepository.getInstagramHandle().catch(() => null),
    // 34g / NN-07: the shop name is a `Setting`, read live (never the deleted env var).
    settingsRepository.brandName(),
  ]);

  // §2D / AC 7: the LIVE commerce read. A Postgres failure OMITS the grids and the DB-derived
  // numbers — the story still renders, 200, never a 500.
  let grids: StudioGrids | null = null;
  try {
    grids = await studioRepository.getStudioGrids(CURRENCY);
  } catch (error) {
    reportStudioGridFailure(error);
  }

  const journal = await loadJournalTeaser();

  const years = yearsPractising(profile, now);
  const stills = stillViews(profile?.processStills ?? []);
  const willNotDo = profile?.willNotDo ?? [];
  const categoryLinks = grids?.categoryLinks ?? [];
  const hasAvailable = grids !== null && grids.available.length > 0;

  // The `<h1>` is HER NAME (§2B section 1). "The studio" is the honest neutral fallback when the
  // Setting row is absent — never an invented name and never a hard-coded literal one (AC 3).
  const heading = artisanName ?? 'The studio';

  const portraitId = profile?.portraitMediaId ?? null;
  const portraitAlt = profile?.portraitAltText ?? null;
  const portraitSrc = portraitId === null ? null : imageUrl(portraitId, PORTRAIT_WIDTH);

  // §2E / AC 8: ONE ld+json, ONE @graph — Person + AboutPage + BreadcrumbList + Organization,
  // server-rendered into the initial HTML, with NO aggregateRating anywhere (SD-E). The markup
  // matches the visible page (SD-B): the same name, portrait, sentence and traditions. Phase 49's
  // CSP adds the nonce; there is no nonce seam in the tree yet, so it renders without one.
  const jsonLd = serializeJsonLd(
    buildStudioJsonLd({
      brandName,
      siteUrl: env.NEXT_PUBLIC_SITE_URL,
      artisanName: heading,
      pageName: page.title,
      description: profile?.oneSentence ?? page.dek,
      portraitUrl: portraitSrc,
      instagramUrl: instagramProfileUrl(instagramHandle),
      pressUrls: (profile?.pressLinks ?? []).map((link) => link.url),
      // AC-ART-01: the traditions are DERIVED from the Products in the live grid, never hard-coded.
      knowsAbout: categoryLinks.map((link) => link.label),
    }),
  );

  return (
    <article className="ui-studio">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* ── Section 1: the portrait hero. The <h1> is her name; the sub-line is the Setting town
             and the checkable year she began. AMENDMENT-02 (paintings-first) governs the trade
             word: the phase sketched "Painter and knitter", but wool and crochet are RETIRED
             categories — calling her a knitter would be dishonest, so it reads "Painter". Flagged. */}
      <header className="ui-studio__hero">
        <Container width="content" className="ui-studio__hero-head">
          <Breadcrumbs
            items={[
              { label: 'Home', href: '/' },
              { label: 'Studio', href: null },
            ]}
          />
          <h1 className="ui-studio__title font-display text-display-xl text-ink-primary">
            {heading}
          </h1>
          <p className="ui-studio__subline text-body-m text-ink-secondary">
            <span>Painter</span>
            {studioTown !== null && (
              <>
                <span aria-hidden="true"> · </span>
                <span>{studioTown}</span>
              </>
            )}
            {profile?.practisingSinceYear != null && (
              <>
                <span aria-hidden="true"> · </span>
                <span>{`practising since ${String(profile.practisingSinceYear)}`}</span>
              </>
            )}
          </p>
        </Container>
        <StudioPortrait
          image={
            portraitSrc === null || portraitAlt === null
              ? null
              : {
                  src: portraitSrc,
                  alt: portraitAlt,
                  width: PORTRAIT_WIDTH,
                  height: PORTRAIT_HEIGHT,
                }
          }
        />
      </header>

      {/* ── Section 2: her voice — the document's Portable Text through the SHARED renderer (12D,
             reused verbatim, never forked), inside the ≤ 68ch prose measure. */}
      <section className="ui-studio-section" aria-labelledby="studio-voice-heading">
        <Container width="prose">
          <h2
            id="studio-voice-heading"
            className="ui-studio-section__heading font-display text-heading-l text-ink-primary"
          >
            In her own words
          </h2>
          <div className="ui-studio__voice">
            <PortableTextRenderer blocks={page.bodyPortableText} resolvers={resolvers} />
          </div>

          {/* "What I will not do" — honest disclosure, plain sentences (§12.2.1's block list).
              Omitted entirely when the document carries none — never an empty list. */}
          {willNotDo.length > 0 && (
            <div className="ui-studio__refusals">
              <h3 className="font-display text-heading-m text-ink-primary">What I will not do</h3>
              <ul className="ui-studio__refusal-list text-body-m text-ink-secondary">
                {willNotDo.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Her signature closes her voice. Decorative in the strict sense — it carries no
              information the words do not — but it IS a picture of her mark, so it gets real alt
              text naming what it is, never the brand and never her name alone (NN-03). */}
          {profile?.signatureMediaId != null && (
            <ImageFrame
              source={signatureSource(profile.signatureMediaId)}
              seed={profile.signatureMediaId}
              ratio={`${String(SIGNATURE_WIDTH)} / ${String(SIGNATURE_HEIGHT)}`}
              frameClassName="ui-studio__signature"
              imageClassName="ui-studio__signature-image"
              loading="lazy"
              decoding="async"
            />
          )}
        </Container>
      </section>

      {/* ── Section 3: the hands — the process stills, captioned as steps. Keyboard-operable arrows
             and a visible count; NEVER swipe-only (AC 5c). Omitted when the document has no stills. */}
      {stills.length > 0 && (
        <section className="ui-studio-section" aria-labelledby="studio-process-heading">
          <Container width="content">
            <h2
              id="studio-process-heading"
              className="ui-studio-section__heading font-display text-heading-l text-ink-primary"
            >
              The hands
            </h2>
            <ProcessStrip stills={stills} />
          </Container>
        </section>
      )}

      {/* ── Section 4: the numbers.
             AC-ART-02 / OQ-13: EVERY number here is derivable from real data — the checkable year
             she began, and counts computed from Postgres this request. Capacity, hours-per-piece and
             dye-lots-per-year are BLOCKED on OQ-13 and are OMITTED ENTIRELY rather than estimated.
             Do not add a number here without a real source.
             `--inert` carries the §4 constraint-6 `content-visibility` containment: this section
             holds no interactive target, so skipping its layout cannot make an axe target-size
             measurement unmeasurable (see the note in styles.css). */}
      {(years !== null || grids !== null) && (
        <section
          className="ui-studio-section ui-studio-section--inert"
          aria-labelledby="studio-numbers-heading"
        >
          <Container width="content">
            <h2
              id="studio-numbers-heading"
              className="ui-studio-section__heading font-display text-heading-l text-ink-primary"
            >
              The numbers, honestly
            </h2>
            <dl className="ui-studio-numbers">
              {years !== null && (
                <div className="ui-studio-numbers__item">
                  <dt className="text-body-s text-ink-muted">Years at the table</dt>
                  <dd className="ui-studio-numbers__value font-display text-display-l text-ink-primary">
                    {String(years)}
                  </dd>
                </div>
              )}
              {grids !== null && (
                <>
                  <div className="ui-studio-numbers__item">
                    <dt className="text-body-s text-ink-muted">Pieces available today</dt>
                    <dd className="ui-studio-numbers__value font-display text-display-l text-ink-primary">
                      {String(grids.availableCount)}
                    </dd>
                  </div>
                  <div className="ui-studio-numbers__item">
                    <dt className="text-body-s text-ink-muted">Pieces that found a home</dt>
                    <dd className="ui-studio-numbers__value font-display text-display-l text-ink-primary">
                      {String(grids.soldCount)}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </Container>
        </section>
      )}

      {/* ── Section 5: her work, live. Prices and availability are Postgres, this request (AC 5).
             AC-ART-04: zero available Pieces REPLACES the grid with the honest line and the
             sold-archive route — never an empty grid, never an abandoned-looking page, and no
             stubbed signup box (the waitlist is a later phase). */}
      {grids !== null && (
        <section className="ui-studio-section" aria-labelledby="studio-work-heading">
          <Container width="content">
            <div className="ui-studio-section__head">
              <h2
                id="studio-work-heading"
                className="ui-studio-section__heading font-display text-heading-l text-ink-primary"
              >
                Her work, today
              </h2>
              <a className="ui-link ui-link--standalone text-label" href="/shop">
                See what&apos;s available
              </a>
            </div>

            {hasAvailable ? (
              <>
                <ProductGrid variant="paintings">
                  {grids.available.map((view, index) => (
                    <li key={view.id}>
                      <ProductCard
                        view={view}
                        primary={cardMedia(view.primaryImage)}
                        hoverSrc={cardHoverSrc(view.hoverImage)}
                        index={index}
                      />
                    </li>
                  ))}
                </ProductGrid>

                {/* AC-ART-01: the loop closes. The PDP's maker module links HERE; this links back
                    into the catalogue BY CATEGORY — the L1s derived from the Products in the grid
                    above, never a hard-coded list, and omitted with the grid when it is empty. */}
                {categoryLinks.length > 0 && (
                  <nav className="ui-studio__categories" aria-label="Traditions in this work">
                    <p className="text-body-s text-ink-muted">
                      She is painting in these traditions:
                    </p>
                    <ul className="ui-studio__category-list">
                      {categoryLinks.map((link) => (
                        <li key={link.slug}>
                          <a
                            className="ui-link ui-link--inline text-body-m"
                            href={`/shop/${link.slug}`}
                          >
                            {link.label}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </nav>
                )}
              </>
            ) : (
              <div className="ui-studio__empty">
                <p className="text-body-l text-ink-secondary">Everything is sold at the moment.</p>
                <p className="text-body-m">
                  <a className="ui-link ui-link--inline" href="/collections/the-sold-archive">
                    See everything I&apos;ve made and sold
                  </a>
                </p>
              </div>
            )}
          </Container>
        </section>
      )}

      {/* ── Section 6: the sold archive strip — scrimmed cards, the quiet Graphite sold treatment
             ProductCard already owns (canon §5.2). Omitted when nothing has sold — never an empty grid. */}
      {grids !== null && grids.sold.length > 0 && (
        <section className="ui-studio-section" aria-labelledby="studio-sold-heading">
          <Container width="content">
            <div className="ui-studio-section__head">
              <h2
                id="studio-sold-heading"
                className="ui-studio-section__heading font-display text-heading-l text-ink-primary"
              >
                Pieces that found a home
              </h2>
              <a
                className="ui-link ui-link--standalone text-label"
                href="/collections/the-sold-archive"
              >
                Everything I&apos;ve made and sold
              </a>
            </div>
            <ProductGrid variant="paintings">
              {grids.sold.map((view, index) => (
                <li key={view.id}>
                  <ProductCard
                    view={view}
                    primary={cardMedia(view.primaryImage)}
                    hoverSrc={cardHoverSrc(view.hoverImage)}
                    index={index}
                  />
                </li>
              ))}
            </ProductGrid>
          </Container>
        </section>
      )}

      {/* ── Section 7: commissions. D1 (14g): `/commissions/request` is phase 43 (M4) and does
             NOT exist, so nothing here links to it — the invitation reaches a human on the
             contact page, where "A commission" is one of the topics. Still no form of any kind
             on this page (§3). */}
      <section className="ui-studio-section" aria-labelledby="studio-commissions-heading">
        <Container width="prose">
          <h2
            id="studio-commissions-heading"
            className="ui-studio-section__heading font-display text-heading-l text-ink-primary"
          >
            Something made for you
          </h2>
          <p className="text-body-l text-ink-secondary">
            If you want a piece made for a particular wall — a size, a story, a pair of colours — I
            take a small number of commissions when my hands have room. I will tell you honestly
            whether I can, and by when, before you pay anything.
          </p>
          <p className="mt-6 text-body-m">
            <a className="ui-link ui-link--inline" href="/pages/contact">
              Ask me about a commission
            </a>
          </p>
        </Container>
      </section>

      {/* ── Section 8: the journal — the 3 newest published posts, words from Sanity, hero bytes from
             the Postgres Media they reference (DM-10). Omitted entirely when there are none. */}
      {journal.length > 0 && (
        <section className="ui-studio-section" aria-labelledby="studio-journal-heading">
          <Container width="content">
            <div className="ui-studio-section__head">
              <h2
                id="studio-journal-heading"
                className="ui-studio-section__heading font-display text-heading-l text-ink-primary"
              >
                From the journal
              </h2>
              <a className="ui-link ui-link--standalone text-label" href="/journal">
                Read the journal
              </a>
            </div>
            <ul className="ui-studio__journal">
              {journal.map(({ post, image }) => {
                const date = formatJournalDate(post.publishedAt);
                return (
                  <li key={post.slug}>
                    <JournalCard
                      id={post.slug}
                      href={`/journal/${post.slug}`}
                      title={post.title}
                      dek={post.dek}
                      dateLabel={date?.label ?? null}
                      dateTime={date?.machine ?? null}
                      image={image}
                    />
                  </li>
                );
              })}
            </ul>
          </Container>
        </section>
      )}

      {/* ── Section 9: reachability. The promise is the studio's own, in her voice, with the route to
             reach her. `/pages/contact` lands in 14f — the link is honest today and 404s until then. */}
      <section
        className="ui-studio-section ui-studio__reach"
        aria-labelledby="studio-reach-heading"
      >
        <Container width="prose">
          <h2
            id="studio-reach-heading"
            className="ui-studio-section__heading font-display text-heading-l text-ink-primary"
          >
            Write to me
          </h2>
          <p className="text-body-l text-ink-secondary">
            I reply within one working day, from the studio.
          </p>
          <p className="mt-6 text-body-m">
            <a className="ui-link ui-link--inline" href="/pages/contact">
              Write to the studio
            </a>
          </p>
        </Container>
      </section>
    </article>
  );
}
