import type { APIRequestContext } from '@playwright/test';

/**
 * Is the DAM delivering images at all?
 *
 * Phase 15e §2.1.2 made "no Cloudinary account" a first-class rendering state: while
 * `CLOUDINARY_CLOUD_NAME` is the `unconfigured` sentinel, every derivative URL is known to 404, so
 * the storefront emits NO `<img>` anywhere and renders the designed placeholder motif instead. That
 * is correct, expected behaviour — the owner adds her photographs before launch.
 *
 * It does, however, make the phase-7E/08b/08c specs that assert the DELIVERED-image contract (the
 * pinned `cs_srgb` URLs, the eager/lazy ladder, the hover cross-fade, the zoom rung ladder, the
 * eight alt texts) unverifiable in this state. Those specs are not wrong and must not be rewritten
 * to assert the placeholder — that would delete the coverage that matters once photographs exist.
 * They skip, loudly, with this reason, and light up again the moment the DAM is configured.
 *
 * `e2e/image-degradation.spec.ts` covers the placeholder state itself, unconditionally.
 */
export const DAM_SKIP_REASON =
  'The DAM is unconfigured (phase 15e): the storefront renders the designed placeholder and emits ' +
  'no <img>, so the delivered-image contract cannot be observed. Set CLOUDINARY_CLOUD_NAME to a ' +
  'real cloud and this spec runs again. The placeholder state is covered by image-degradation.spec.';

let cached: boolean | null = null;

export async function damDeliversImages(request: APIRequestContext): Promise<boolean> {
  if (cached === null) {
    const response = await request.get('/shop');
    cached = (await response.text()).includes('<img');
  }
  return cached;
}
