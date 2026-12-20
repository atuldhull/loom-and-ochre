import fs from 'node:fs/promises';
import path from 'node:path';
import { pool, createPainting, addPhoto } from './db.js';
import { savePhoto } from './images.js';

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
    const saved = await savePhoto(path.resolve('seed/images', p.image), p.slug);
    await addPhoto(id, { ...saved, alt: p.alt });
  }
  return list.length;
}
