import fs from 'node:fs/promises';
import path from 'node:path';
import { pool, createPainting, addPhoto } from './db.js';
import { savePhoto, UPLOADS_DIR } from './images.js';

// Creates the tables if they are missing. Safe to run on every start.
export async function ensureSchema() {
  const sql = await fs.readFile(path.resolve('schema.sql'), 'utf8');
  const statements = sql.split(';').map((s) => s.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
  for (const s of statements) await pool.query(s);
}

// Loads the starting paintings from seed/ when the paintings table is empty.
export async function seedIfEmpty() {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM paintings');
  if (n > 0) return 0;
  const list = JSON.parse(await fs.readFile(path.resolve('seed/paintings.json'), 'utf8'));
  for (const p of list) {
    const id = await createPainting({ ...p, status: 'available' });
    const saved = await savePhoto(path.resolve('seed/images', p.image), p.slug, `${p.slug}-seed.jpg`);
    await addPhoto(id, { ...saved, alt: p.alt });
  }
  return list.length;
}

// Hosts with a temporary disk (like Render's free plan) lose public/uploads on every restart.
// This re-creates any missing photo of the starting paintings from seed/images.
export async function restoreSeedPhotos() {
  const list = JSON.parse(await fs.readFile(path.resolve('seed/paintings.json'), 'utf8'));
  const [rows] = await pool.query(
    'SELECT ph.file, p.slug FROM photos ph JOIN paintings p ON p.id = ph.painting_id WHERE p.slug IN (?)',
    [list.map((p) => p.slug)],
  );
  let restored = 0;
  for (const row of rows) {
    const exists = await fs.access(path.join(UPLOADS_DIR, row.file)).then(() => true, () => false);
    if (exists || row.file !== `${row.slug}-seed.jpg`) continue; // only the starting photos
    const seed = list.find((p) => p.slug === row.slug);
    await savePhoto(path.resolve('seed/images', seed.image), row.slug, row.file);
    restored++;
  }
  return restored;
}
