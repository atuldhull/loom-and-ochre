import { can, deriveMode, deriveSystemStates } from '@repo/core/access';
import { buildSignedUpload } from '@repo/adapter-cloudinary/sign';
import { isCloudinaryConfigured } from '@repo/adapter-cloudinary/image-url';
import { z } from 'zod';

import { readProductMediaOwner } from '@repo/db/repositories/media';

import {
  adminActionRequest,
  assertAdminAction,
  AdminActionDeniedError,
} from '../../../../actions/_guard';
import { env } from '../../../../env';
import { consoleDatabase } from '../../../../server/database';
import { genericAdminNotFound } from '../../../../server/not-found-response';
import { checkAdminSignInLimit } from '../../../../server/rate-limit';
import { adminSecurityHeaders } from '../../../../server/security-headers';
import { ceremonyMethodNotFound } from '../../../../server/action-route';

/**
 * `POST /api/cloudinary/sign` → a SIGNED direct-upload signature so the browser uploads straight to
 * Cloudinary, our secrets never leaving the server (phase 35e §2.1).
 *
 * **THE SINGLE MOST DANGEROUS THING IN PHASE 35** (35e §1): a signing endpoint that signs
 * client-supplied parameters is an open upload relay on our Cloudinary account. This route defends
 * against that with two walls:
 *
 *  1. **Authorised like a mutation** — CVE-2025-29927: a route handler is a public HTTP endpoint,
 *     so it re-derives everything server-side and never trusts middleware or a client flag. It
 *     loads the session (`assertAdminAction`, the SAME gate `defineAction` calls), derives the mode
 *     (`deriveMode`, never asserted), checks the capability (`media.write`, DEFAULT DENY), and is
 *     rate-limited on the EXISTING Upstash limiter — a signing endpoint is a credential-minting
 *     oracle, exactly like `previewPriceChange`, so it shares that read-path bucket.
 *  2. **The signature is computed over SERVER-CHOSEN parameters ONLY** — the body's Zod schema is
 *     `.strict()` and the client may send ONLY `{ productId, clientQueueId }`. A `folder`,
 *     `public_id`, `upload_preset`, `transformation`, `eager` or `notification_url` in the body is
 *     an UNKNOWN KEY: the parse fails and the request is REJECTED (the generic 404, which carries
 *     no signature) — never sanitised-and-continued. The pinned folder / public_id / transformation
 *     / formats live in `adapters/cloudinary/sign`, the ONE place that names the vendor.
 *
 * `DEGRADED{cloudinary}` (here: Cloudinary is not configured yet) denies `media.write` and returns
 * a NAMED error, not a 500 — and it does NOT deny `catalogue.write`, so the editor still saves
 * words (35f/35g). Secrets stay server-side; nothing here is ever named `NEXT_PUBLIC_*`.
 */

export const dynamic = 'force-dynamic';

/** The client may send ONLY these two. Everything else is an unknown key and the request is
 *  REJECTED — `clientQueueId` is a hostile browser string, held to a safe path-segment charset. */
const SignBodySchema = z
  .object({
    productId: z.uuid(),
    clientQueueId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'a safe per-file id'),
  })
  .strict();

/** The route's own gate spec — a mutation, un-guarded (an upload is the everyday act of the shop). */
const SIGN_SPEC = { name: 'cloudinary.sign', mutating: true } as const;

const SIGN_PATH = '/api/cloudinary/sign';

/** The DAM credentials, from the console's own env parse (never `process.env` at a call site). All
 *  three server-only; `configured` is false while any is still the honest `unconfigured` default. */
function cloudinaryConfig(): {
  readonly cloudName: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly configured: boolean;
} {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;
  const configured =
    isCloudinaryConfigured(cloudName) && apiKey !== 'unconfigured' && apiSecret !== 'unconfigured';
  return { cloudName, apiKey, apiSecret, configured };
}

function jsonHeaders(): Record<string, string> {
  return {
    ...adminSecurityHeaders({ pathname: SIGN_PATH, nonce: null }),
    'content-type': 'application/json; charset=utf-8',
  };
}

/**
 * `DEGRADED{cloudinary}`: a NAMED refusal, not a 500 (35e §2.1). Disclosed to the authenticated
 * owner so a UI can say why uploads are paused while words still save. 503 — the dependency is down.
 */
function mediaUploadsUnavailable(): Response {
  return new Response(
    JSON.stringify({
      error: 'MEDIA_UPLOADS_UNAVAILABLE',
      message:
        'Photo uploads are paused because the image service is not connected yet. You can still edit and save everything else; add the image service to turn uploads back on.',
    }),
    { status: 503, headers: jsonHeaders() },
  );
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();

  // ---- 1. THE SESSION, SERVER-SIDE. Any gate denial is the ONE generic 404 (SEC-228/236). ------
  let admin;
  try {
    admin = await assertAdminAction(SIGN_SPEC, adminActionRequest(request));
  } catch (error: unknown) {
    if (error instanceof AdminActionDeniedError) return genericAdminNotFound(startedAt);
    throw error;
  }

  // ---- 2. THE MODE, DERIVED (never asserted, never from the payload). --------------------------
  const mode = deriveMode({
    origin: 'ADMIN',
    session: { subjectType: admin.subjectType, role: admin.role },
    factors: { google: admin.factors.google, passkey: admin.factors.passkey },
  });

  // ---- 3. THE CAPABILITY, with Cloudinary's health folded into the system state. ---------------
  const config = cloudinaryConfig();
  // `health.cloudinary = true` means DOWN. Unconfigured is "down" for the purposes of media.write.
  const snapshot = deriveSystemStates({
    previewToken: false,
    maintenanceMode: false,
    health: { cloudinary: !config.configured, sanity: false, gateway: false },
  });

  if (!can(mode, 'media.write', snapshot.states, snapshot.degraded)) {
    // Distinguish "denied only because Cloudinary is down" from "this mode never had media.write".
    // The first is an honest, named degraded refusal; the second is the opaque generic 404.
    const wouldHoldIfHealthy = can(mode, 'media.write', [], snapshot.degraded);
    if (wouldHoldIfHealthy && !config.configured) {
      return mediaUploadsUnavailable();
    }
    return genericAdminNotFound(startedAt);
  }

  // ---- 4. RATE LIMIT — the EXISTING Upstash limiter (a signing route mints a credential). ------
  if ((await checkAdminSignInLimit('PREVIEW_PER_SESSION', admin.sessionId)) === 'DENY') {
    return genericAdminNotFound(startedAt);
  }

  // ---- 5. THE BODY, strict. An unknown key (folder/public_id/upload_preset/transformation/…) is
  //         REJECTED here — the parse fails and the request becomes the generic 404, which carries
  //         no signature. Authorisation precedes validation, exactly as the kernel orders it. ----
  const raw: unknown = await request.json().catch(() => null);
  const parsed = SignBodySchema.safeParse(raw);
  if (!parsed.success) return genericAdminNotFound(startedAt);

  // ---- 6. THE PRODUCT MUST EXIST AND NOT BE SOFT-DELETED (verified server-side). ---------------
  const owner = await readProductMediaOwner(consoleDatabase.db, parsed.data.productId);
  if (owner === null) return genericAdminNotFound(startedAt);

  // ---- 7. THE SIGNATURE, over SERVER-CHOSEN params only. Nothing the client sent beyond
  //         productId (→ folder) and clientQueueId (→ public_id) reaches the signature. ----------
  const signed = buildSignedUpload({
    cloudName: config.cloudName,
    apiKey: config.apiKey,
    apiSecret: config.apiSecret,
    productId: parsed.data.productId,
    clientQueueId: parsed.data.clientQueueId,
    now: () => new Date(),
  });

  return new Response(
    JSON.stringify({
      cloudName: signed.cloudName,
      apiKey: signed.apiKey,
      timestamp: signed.timestamp,
      signature: signed.signature,
      folder: signed.folder,
      publicId: signed.publicId,
      format: signed.format,
      allowedFormats: signed.allowedFormats,
      transformation: signed.transformation,
      maxBytes: signed.maxBytes,
    }),
    { status: 200, headers: jsonHeaders() },
  );
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
