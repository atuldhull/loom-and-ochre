import { notFound } from 'next/navigation';

import { isConsoleFormHarnessEnabled } from '../../../../env';
import { STUDIO_LOCKED_MESSAGE } from '../../../../server/lockdown';

import { loadHarnessData } from './harness-data';
import { HarnessForm } from './harness-form';

/**
 * `/_dev/console-form` — the dev-only harness that exercises `<ConsoleForm>` against the EXISTING,
 * non-guarded, versioned `product.update` action (phase 34d §2.5).
 *
 * **This pattern has no real screen yet** — the product editor is phase 35, the settings forms are
 * phase 40 — so the acceptance criteria (the FR-STUDIO-092 event matrix and the conflict flow) need
 * one route to drive. It is inside the `(console)` group, so the shell's gate admits only a
 * fully-authenticated owner; and it is **`notFound()` unless `NODE_ENV !== 'production'`** (AC-6),
 * so it ships to no customer.
 *
 * It registers no action, invents no env var and stubs nothing server-side — it drives an existing
 * action through `defineAction`, and its E2E asserts against real `AuditLog` rows.
 */
export const dynamic = 'force-dynamic';

export default async function ConsoleFormHarnessPage({
  searchParams,
}: {
  readonly searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Dev-only. In production this route does not exist (SEC-236: the generic not-found).
  if (!isConsoleFormHarnessEnabled()) notFound();

  const params = searchParams === undefined ? undefined : await searchParams;
  const rawId = params?.productId;
  const productId = typeof rawId === 'string' ? rawId : undefined;

  const { product, locked } = await loadHarnessData(productId);

  return (
    <section className="console-harness">
      <h1 className="console-harness__title">Console form harness</h1>
      <p className="console-harness__note">
        A development-only screen for exercising the shared Console form. It edits a real Product
        through <code>product.update</code>; every save writes one real audit-log row.
      </p>

      {product === null ? (
        <p className="console-harness__note">
          There is no Product to edit yet. Seed one, or pass <code>?productId=…</code>.
        </p>
      ) : (
        <HarnessForm
          productId={product.id}
          version={product.version}
          title={product.title}
          subtitle={product.subtitle ?? ''}
          descriptionHtml={product.descriptionHtml ?? ''}
          storyHtml={product.storyHtml ?? ''}
          materialsDeclaration={product.materialsDeclaration}
          locked={locked}
          lockedReason={STUDIO_LOCKED_MESSAGE}
        />
      )}
    </section>
  );
}
