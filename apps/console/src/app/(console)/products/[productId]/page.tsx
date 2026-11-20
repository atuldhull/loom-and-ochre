import { notFound } from 'next/navigation';

import { loadProductEditor } from '../../../../server/product-editor';
import { loadProductPanelData } from '../../../../server/product-editor-panels';
import { loadProductMedia } from '../../../../server/product-media';
import { readLockdownState, STUDIO_LOCKED_MESSAGE } from '../../../../server/lockdown';
import { CopyPanel } from '../../../../ui/products/copy-panel';
import { MediaStudio } from '../../../../ui/products/media/media-studio';
import { CustomsPanel } from '../../../../ui/products/customs-panel';
import { PENDING_PANELS_ID } from '../../../../ui/products/gate-focus';
import { OrganisationPanel } from '../../../../ui/products/organisation-panel';
import { PricePanel } from '../../../../ui/products/price-panel';
import { ProductBasicsPanel } from '../../../../ui/products/product-basics-panel';
import { PublishPanel } from '../../../../ui/products/publish-panel';
import { ReadyToPublishChecklist } from '../../../../ui/products/ready-to-publish-checklist';
import { SeoPanel } from '../../../../ui/products/seo-panel';
import { ToySafetyPanel } from '../../../../ui/products/toy-safety-panel';

/**
 * `/products/[productId]` — the product editor shell. 35f pinned the Ready-to-publish checklist and
 * shipped the basics + copy panels; 35g adds the six that let Aarti actually satisfy the gate:
 * Organisation (category + tags), Customs, Toy safety (toys leaf only), Price, SEO and the Publish
 * controls. A SERVER component loads the Product, runs `evaluatePublishGate` ON THE SERVER, and
 * hands the `GateFailure[]` to the pinned checklist AND to the PublishPanel (one source of truth).
 *
 * 35h adds the resumable photo queue + alt-text panels (MediaStudio). Still deliberately absent: the
 * availability/stock editor (36); its checklist rows focus the honest "more panels are coming" region.
 */

export const dynamic = 'force-dynamic';

export default async function ProductEditorPage({
  params,
}: {
  readonly params: Promise<{ readonly productId: string }>;
}) {
  const { productId } = await params;
  const product = await loadProductEditor(productId);
  if (product === null) notFound();

  const panels = await loadProductPanelData(productId);
  if (panels === null) notFound();

  const media = await loadProductMedia(productId);

  const lockdown = await readLockdownState();
  const locked = lockdown.locked;

  return (
    <section className="editor">
      <header className="editor__head">
        <p className="editor__eyebrow">Editing a piece</p>
        <h1 className="editor__title">{product.title.trim() === '' ? 'Untitled piece' : product.title}</h1>
      </header>

      <ReadyToPublishChecklist failures={product.failures} />

      <div className="editor__panels">
        <ProductBasicsPanel
          productId={product.id}
          version={product.version}
          title={product.title}
          subtitle={product.subtitle}
          slug={product.slug}
          status={product.status}
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />

        <CopyPanel
          productId={product.id}
          version={product.version}
          storyHtml={product.storyHtml}
          descriptionHtml={product.descriptionHtml}
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />

        {/* 35h — the resumable photo queue + alt text. Both panels share one client mount so they
            reconcile the same queue against the server's MediaUpload/Media rows on load. */}
        <MediaStudio
          productId={product.id}
          productTitle={product.title}
          serverUploads={media.serverUploads}
          serverMedia={media.serverMedia}
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />

        <OrganisationPanel
          productId={product.id}
          version={product.version}
          categoryId={panels.customs.categoryId}
          categoryTree={panels.categoryTree}
          tagVocabulary={panels.tagVocabulary}
          assignedTags={panels.assignedTags}
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />

        <CustomsPanel
          productId={product.id}
          version={product.version}
          initial={{
            hsCode: panels.customs.hsCode,
            countryOfOrigin: panels.customs.countryOfOrigin,
            materialsDeclaration: panels.customs.materialsDeclaration,
            isHandmadeDeclaration: panels.customs.isHandmadeDeclaration,
            netWeightGrams: panels.customs.netWeightGrams,
            customsValueUsdMinor: panels.customs.customsValueUsdMinor,
          }}
          defaultVariant={
            panels.defaultVariant === null
              ? null
              : {
                  weightGrams: panels.defaultVariant.weightGrams,
                  dimensionsMm: panels.defaultVariant.dimensionsMm,
                }
          }
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />

        {/* Toys leaf ONLY (§6.10.2). Dormant at launch — no toy Categories exist (AMENDMENT-02). */}
        {product.isToysLeaf && (
          <ToySafetyPanel
            productId={product.id}
            version={product.version}
            initial={panels.toySafety}
            locked={locked}
            lockedReason={STUDIO_LOCKED_MESSAGE}
          />
        )}

        {/* US storefront: the USD price is what buyers see; INR stays the mandatory base price. */}
        <PricePanel
          currency="USD"
          panelId="panel-price-usd"
          title="Price (US dollars — shown to buyers)"
          variantId={panels.defaultVariant?.variantId ?? null}
          currentPriceMinor={panels.defaultVariant?.usdPriceMinor ?? null}
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />

        <PricePanel
          title="Base price (Indian rupees — required)"
          variantId={panels.defaultVariant?.variantId ?? null}
          currentPriceMinor={panels.defaultVariant?.inrPriceMinor ?? null}
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />

        <SeoPanel
          productId={product.id}
          version={product.version}
          slug={product.slug}
          status={product.status}
          seoTitle={panels.customs.seoTitle}
          seoDescription={panels.customs.seoDescription}
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />

        <PublishPanel
          productId={product.id}
          version={product.version}
          status={product.status}
          gateFailures={product.failures}
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />

        {/*
          The honest home for the fixes the editor cannot yet make: an availability/stock field (36),
          a piece record. "Fix this" on one of those focuses this region — "the panel that will hold
          it". Photographs now have their own panels above (35h). The checklist already says, in the
          gate's words, exactly what each one needs.
        */}
        <section
          id={PENDING_PANELS_ID}
          className="editor-panel editor-panel--pending"
          tabIndex={-1}
          aria-labelledby="panel-pending-title"
        >
          <h2 id="panel-pending-title" className="editor-panel__title">
            Stock and availability are on the way
          </h2>
          <p className="editor-panel__note">
            The stock and availability details get their own panel soon. The checklist above lists
            exactly what each one still needs. This piece stays a draft until they are done, which is
            exactly right.
          </p>
        </section>
      </div>
    </section>
  );
}
