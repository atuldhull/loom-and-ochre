import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';

export const UPLOADS_DIR = process.env.UPLOADS_DIR || path.resolve('public/uploads');

// Saves a photo in two sizes: name.jpg (large, for the painting page) and name-sm.jpg (cards).
// Pass `file` to write under an existing name (used to restore wiped photos).
export async function savePhoto(input, baseName, file = `${baseName}-${crypto.randomBytes(3).toString('hex')}.jpg`) {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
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

// Rotates or crops a saved photo. Writes it under a new name (so browsers don't show a
// cached old version) and removes the old files. `edit` receives and returns a sharp image.
export async function editPhoto(oldFile, baseName, edit) {
  const input = await fs.readFile(path.join(UPLOADS_DIR, oldFile));
  const output = await edit(sharp(input)).toBuffer();
  const saved = await savePhoto(output, baseName);
  await removePhotoFiles(oldFile);
  return saved;
}

export function smallName(file) {
  return file.replace(/\.jpg$/, '-sm.jpg');
}

export async function removePhotoFiles(file) {
  for (const f of [file, smallName(file)]) {
    await fs.rm(path.join(UPLOADS_DIR, f), { force: true });
  }
}
