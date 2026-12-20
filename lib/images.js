import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';

export const UPLOADS_DIR = process.env.UPLOADS_DIR || path.resolve('public/uploads');

// Saves a photo in two sizes: name.jpg (large, for the painting page) and name-sm.jpg (cards).
export async function savePhoto(input, baseName) {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const file = `${baseName}-${crypto.randomBytes(3).toString('hex')}.jpg`;
  const img = sharp(input).rotate(); // .rotate() applies the phone's EXIF orientation
  const large = await img.clone()
    .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(path.join(UPLOADS_DIR, file));
  await img.clone()
    .resize({ width: 700, height: 700, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 78, mozjpeg: true })
    .toFile(path.join(UPLOADS_DIR, smallName(file)));
  return { file, width: large.width, height: large.height };
}

export function smallName(file) {
  return file.replace(/\.jpg$/, '-sm.jpg');
}

export async function removePhotoFiles(file) {
  for (const f of [file, smallName(file)]) {
    await fs.rm(path.join(UPLOADS_DIR, f), { force: true });
  }
}
