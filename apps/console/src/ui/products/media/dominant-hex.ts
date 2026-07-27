'use client';

/**
 * ui/products/media/dominant-hex — the one placeholder colour we persist (phase 35h §2.2, §2.3).
 * `Media.dominantHex` is the load placeholder while a photo streams in; the base64 LQIP stays
 * DEFERRED (35e §3 deferred it a second time — do not build it here). We extract a single average
 * colour from the selected image, in the browser, before upload, and hand it to
 * `mediaUpload.markUploaded`.
 *
 * Averaging a downscaled draw is deliberately crude and cheap — it is a skeleton tint, not colour
 * science, and it runs on a phone. Any failure (no canvas, a decode error, a tainted context)
 * returns `null`: a missing dominant colour is a normal state (the placeholder just falls back to
 * the sunken-surface token), never an error.
 */

const SAMPLE_EDGE = 16;

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
}

/** Average colour of an image `File` as `#RRGGBB`, or `null` if it cannot be computed. */
export async function extractDominantHex(file: File): Promise<string | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_EDGE;
    canvas.height = SAMPLE_EDGE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) return null;
    context.drawImage(bitmap, 0, 0, SAMPLE_EDGE, SAMPLE_EDGE);
    const { data } = context.getImageData(0, 0, SAMPLE_EDGE, SAMPLE_EDGE);
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] ?? 0;
      if (alpha === 0) continue;
      r += data[i] ?? 0;
      g += data[i + 1] ?? 0;
      b += data[i + 2] ?? 0;
      count += 1;
    }
    if (count === 0) return null;
    return `#${toHexByte(r / count)}${toHexByte(g / count)}${toHexByte(b / count)}`;
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}
