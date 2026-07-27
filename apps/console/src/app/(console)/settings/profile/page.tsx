import {
  createCloudinaryImageUrlBuilder,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import { settingsRepository } from '@repo/db/repositories/settings';
import { readPortraitMedia } from '@repo/db/repositories/studio-profile';

import { env } from '../../../../env';
import { consoleDatabase } from '../../../../server/database';
import { readLockdownState, STUDIO_LOCKED_MESSAGE } from '../../../../server/lockdown';
import { ProfileForm, type PortraitView, type StudioProfileDraftView } from '../../../../ui/settings/profile-form';

/**
 * `/settings/profile` — the Studio Profile screen (phase 34f §2.4).
 *
 * The `(console)` layout has already gated this request (session → mode → default-deny) before this
 * renders; this page only READS the current identity values and hands them to `<ProfileForm>`,
 * which writes through the ONE guarded `studioProfile.update` action. `force-dynamic` because the
 * values and the lockdown state are per-request (never a cached form).
 */
export const dynamic = 'force-dynamic';

// A `gallery-main` allowlisted width (§18.3.2: 640 is its smallest); the portrait renders at ~320 CSS
// px but a 640 source keeps it crisp on a 2× phone. 320 is NOT on the allowlist and buildImageUrl
// throws on an off-list width — that threw a 500 on this page whenever a portrait + a configured
// Cloudinary were both present (caught by the 34f screenshot).
const PORTRAIT_WIDTH = 640;

function portraitUrl(publicId: string): string | null {
  if (!isCloudinaryConfigured(env.CLOUDINARY_CLOUD_NAME)) return null;
  // Never let a portrait-URL detail 500 the page whose whole job is letting the owner fix things:
  // a bad width/publicId falls back to the motif placeholder (the 15e posture), not a crash.
  try {
    return createCloudinaryImageUrlBuilder({ cloudName: env.CLOUDINARY_CLOUD_NAME }).buildImageUrl({
      publicId,
      colourCritical: true,
      preset: 'gallery-main',
      width: PORTRAIT_WIDTH,
      format: 'jpg',
    });
  } catch {
    return null;
  }
}

export default async function StudioProfilePage() {
  const profile = await settingsRepository.readStudioProfile();
  const values = profile.values;

  const draft: StudioProfileDraftView = {
    brandName: values.brandName ?? '',
    brandTagline: values.brandTagline ?? '',
    legalEntityName: values.legalEntityName ?? '',
    businessAddress: values.businessAddress ?? '',
    taxId: values.taxId ?? '',
    artisanName: values.artisanName ?? '',
    studioTown: values.studioTown ?? '',
    artisanOneLine: values.artisanOneLine ?? '',
    artisanYearsPractising:
      values.artisanYearsPractising === null ? '' : String(values.artisanYearsPractising),
    artisanPortraitMediaId: values.artisanPortraitMediaId ?? '',
    studioEmail: values.studioEmail ?? '',
    whatsappNumber: values.whatsappNumber ?? '',
    instagramHandle: values.instagramHandle ?? '',
    postal: {
      streetAddress: values.studioPostalAddress?.streetAddress ?? '',
      addressLocality: values.studioPostalAddress?.addressLocality ?? '',
      addressRegion: values.studioPostalAddress?.addressRegion ?? '',
      postalCode: values.studioPostalAddress?.postalCode ?? '',
      addressCountry: values.studioPostalAddress?.addressCountry ?? '',
    },
    version: profile.version,
  };

  let portrait: PortraitView = null;
  if (values.artisanPortraitMediaId !== null) {
    const media = await readPortraitMedia(consoleDatabase.db, values.artisanPortraitMediaId).catch(
      () => null,
    );
    if (media !== null) {
      portrait = { src: portraitUrl(media.cloudinaryPublicId), alt: media.altText };
    }
  }

  const lockdown = await readLockdownState().catch(() => null);
  const locked = lockdown?.locked ?? false;

  return (
    <section className="console-profile-page">
      <header className="console-profile-page__head">
        <h1 className="console-profile-page__title">Studio profile</h1>
        <p className="console-profile-page__lede">
          This is who you are on the site — your name, where you work, and how people reach you.
          Change anything here and it updates the public pages when you save. Nothing saves on its
          own.
        </p>
      </header>
      <ProfileForm
        draft={draft}
        portrait={portrait}
        locked={locked}
        lockedReason={locked ? STUDIO_LOCKED_MESSAGE : undefined}
      />
    </section>
  );
}
