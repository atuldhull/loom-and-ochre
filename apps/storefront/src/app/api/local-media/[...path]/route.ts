import { readFile } from 'node:fs/promises';
import path from 'node:path';

import sharp from 'sharp';

import { env } from '../../../../env';

/**
 * GET /api/local-media/<resourceType>/<transform>/<publicId…> — the development-only "local DAM".
 *
 * With `CLOUDINARY_CLOUD_NAME=local` the Cloudinary adapter points every derivative URL here
 * instead of at res.cloudinary.com, using the SAME transform string. This route reads the master
 * `<repo>/.local-media/<publicId>.jpg` and applies the subset of that transform the storefront
 * uses: `w_<n>` (scale down only), `c_fill,ar_4:5` (centre crop), `f_avif|webp|jpg`, and the
 * pinned quality. No enhancement of any kind — the painting is the colour authority.
 *
 * It never serves in production: there the photographs live in Cloudinary.
 */
export const runtime = 'nodejs';

const MEDIA_ROOT = path.resolve(process.cwd(), '..', '..', '.local-media');

const CONTENT_TYPES = { avif: 'image/avif', webp: 'image/webp', jpg: 'image/jpeg' } as const;
type Format = keyof typeof CONTENT_TYPES;

function parseTransform(transform: string): {
  width: number | null;
  format: Format;
  quality: number;
  aspect: number | null;
} {
  let width: number | null = null;
  let format: Format = 'jpg';
  let quality = 85;
  let aspect: number | null = null;
  for (const part of transform.split(',')) {
    if (part.startsWith('w_')) width = Number.parseInt(part.slice(2), 10) || null;
    else if (part.startsWith('f_') && part.slice(2) in CONTENT_TYPES) {
      format = part.slice(2) as Format;
    } else if (part.startsWith('q_')) quality = Number.parseInt(part.slice(2), 10) || 85;
    else if (part.startsWith('ar_')) {
      const [w, h] = part.slice(3).split(':').map(Number);
      if (w && h) aspect = w / h;
    }
  }
  return { width, format, quality, aspect };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  if (env.NODE_ENV === 'production') {
    return new Response('Not found', { status: 404 });
  }

  const segments = (await context.params).path.map((segment) => decodeURIComponent(segment));
  const [resourceType, transform, ...idParts] = segments;
  if (resourceType !== 'image' || transform === undefined || idParts.length === 0) {
    return new Response('Not found', { status: 404 });
  }

  const file = path.resolve(MEDIA_ROOT, `${idParts.join('/')}.jpg`);
  if (!file.startsWith(MEDIA_ROOT + path.sep)) {
    return new Response('Not found', { status: 404 });
  }

  let master: Buffer;
  try {
    master = await readFile(file);
  } catch {
    return new Response('Not found', { status: 404 });
  }

  const { width, format, quality, aspect } = parseTransform(transform);
  let image = sharp(master).rotate();
  if (aspect !== null) {
    const meta = await sharp(master).rotate().metadata();
    const w = meta.width;
    const h = meta.height;
    const cropW = Math.min(w, Math.round(h * aspect));
    const cropH = Math.min(h, Math.round(w / aspect));
    image = image.extract({
      left: Math.round((w - cropW) / 2),
      top: Math.round((h - cropH) / 2),
      width: cropW,
      height: cropH,
    });
  }
  if (width !== null) image = image.resize({ width, withoutEnlargement: true });
  image = image.toColourspace('srgb').toFormat(format === 'jpg' ? 'jpeg' : format, { quality });

  const body = await image.toBuffer();
  return new Response(new Uint8Array(body), {
    headers: {
      'Content-Type': CONTENT_TYPES[format],
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
