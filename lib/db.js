import mysql from 'mysql2/promise';

export const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 5,
  decimalNumbers: true,
  timezone: 'Z',
  // Cloud databases (Aiven, TiDB) need an encrypted connection: DB_SSL=true,
  // plus DB_SSL_CA with the provider's CA certificate when it is not a public one (Aiven).
  ssl: process.env.DB_SSL_CA ? { ca: process.env.DB_SSL_CA.replace(/\\n/g, '\n') }
    : process.env.DB_SSL === 'true' ? {} : undefined,
});

// Store and read times in UTC whatever the server's own time zone is.
pool.pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));

// Styles offered when the styles table is first created. The owner edits the list in Admin → Styles.
export const DEFAULT_STYLES = ['Madhubani', 'Gond', 'Pichwai', 'Kalamkari', 'Warli', 'Pattachitra',
  'Tanjore', 'Mandala', 'Lippan art', 'Watercolor', 'Contemporary'];

export async function listStyles() {
  const [rows] = await pool.query(
    `SELECT s.*, (SELECT COUNT(*) FROM paintings p WHERE p.style = s.name) AS paintings
       FROM styles s ORDER BY s.sort_order, s.name`,
  );
  return rows;
}

// Styles that have at least one painting visitors can see, for the shop filter.
export async function listShopStyles() {
  const [rows] = await pool.query(
    `SELECT s.name FROM styles s
      WHERE EXISTS (SELECT 1 FROM paintings p WHERE p.style = s.name AND p.status <> 'hidden')
      ORDER BY s.sort_order, s.name`,
  );
  return rows.map((r) => r.name);
}

export async function addStyle(name) {
  const [[{ next }]] = await pool.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM styles');
  await pool.query('INSERT INTO styles (name, sort_order) VALUES (?, ?)', [name, next]);
}

// Removes a style only when no painting uses it. Returns false when it is in use.
export async function deleteStyle(id) {
  const [res] = await pool.query(
    'DELETE FROM styles WHERE id = ? AND NOT EXISTS (SELECT 1 FROM paintings p WHERE p.style = styles.name)',
    [id],
  );
  return res.affectedRows > 0;
}
export const STATUSES = ['available', 'sold', 'hidden'];

// Adds the first photo (and all photos when asked) to each painting row.
async function withPhotos(paintings, all = false) {
  if (!paintings.length) return paintings;
  const [photos] = await pool.query(
    'SELECT * FROM photos WHERE painting_id IN (?) ORDER BY sort_order, id',
    [paintings.map((p) => p.id)],
  );
  for (const p of paintings) {
    const mine = photos.filter((ph) => ph.painting_id === p.id);
    p.photo = mine[0] || null;
    if (all) p.photos = mine;
  }
  return paintings;
}

// Public listing: everything except hidden; available first, then sold.
export async function listPaintings({ style, featuredOnly = false } = {}) {
  let sql = "SELECT * FROM paintings WHERE status <> 'hidden'";
  const args = [];
  if (style) {
    sql += ' AND style = ?';
    args.push(style);
  }
  if (featuredOnly) sql += ' AND featured = 1';
  sql += " ORDER BY status = 'sold', sort_order, id";
  const [rows] = await pool.query(sql, args);
  return withPhotos(rows);
}

export async function getPaintingBySlug(slug, { includeHidden = false } = {}) {
  const [rows] = await pool.query('SELECT * FROM paintings WHERE slug = ?', [slug]);
  const p = rows[0];
  if (!p || (p.status === 'hidden' && !includeHidden)) return null;
  return (await withPhotos([p], true))[0];
}

export async function getPaintingById(id) {
  const [rows] = await pool.query('SELECT * FROM paintings WHERE id = ?', [id]);
  return rows[0] ? (await withPhotos([rows[0]], true))[0] : null;
}

export async function listAllPaintings() {
  const [rows] = await pool.query('SELECT * FROM paintings ORDER BY sort_order, id');
  return withPhotos(rows);
}

const FIELDS = ['slug', 'title', 'subtitle', 'style', 'medium', 'width_in', 'height_in', 'price_usd',
  'description', 'story', 'inspiration', 'status', 'featured', 'sort_order'];

export async function createPainting(data) {
  const [res] = await pool.query(
    `INSERT INTO paintings (${FIELDS.join(', ')}) VALUES (${FIELDS.map(() => '?').join(', ')})`,
    FIELDS.map((f) => data[f]),
  );
  return res.insertId;
}

export async function updatePainting(id, data) {
  await pool.query(
    `UPDATE paintings SET ${FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`,
    [...FIELDS.map((f) => data[f]), id],
  );
}

export async function setStatus(id, status) {
  await pool.query('UPDATE paintings SET status = ? WHERE id = ?', [status, id]);
}

export async function deletePainting(id) {
  await pool.query('DELETE FROM paintings WHERE id = ?', [id]);
}

export async function addPhoto(paintingId, { file, alt, width, height }) {
  const [[{ next }]] = await pool.query(
    'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM photos WHERE painting_id = ?',
    [paintingId],
  );
  await pool.query(
    'INSERT INTO photos (painting_id, file, alt, width, height, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
    [paintingId, file, alt, width, height, next],
  );
}

export async function getPhoto(id) {
  const [rows] = await pool.query('SELECT * FROM photos WHERE id = ?', [id]);
  return rows[0] || null;
}

export async function updatePhotoFile(id, { file, width, height }) {
  await pool.query('UPDATE photos SET file = ?, width = ?, height = ? WHERE id = ?', [file, width, height, id]);
}

export async function updatePhotoAlt(id, alt) {
  await pool.query('UPDATE photos SET alt = ? WHERE id = ?', [alt, id]);
}

export async function deletePhoto(id) {
  await pool.query('DELETE FROM photos WHERE id = ?', [id]);
}

// Moves a photo to the front, so it becomes the main photo.
export async function makeMainPhoto(photo) {
  await pool.query('UPDATE photos SET sort_order = sort_order + 1 WHERE painting_id = ?', [photo.painting_id]);
  await pool.query('UPDATE photos SET sort_order = 0 WHERE id = ?', [photo.id]);
}

export async function saveEnquiry({ paintingId, name, email, phone, message }) {
  await pool.query(
    'INSERT INTO enquiries (painting_id, name, email, phone, message) VALUES (?, ?, ?, ?, ?)',
    [paintingId || null, name, email, phone, message],
  );
}

export async function listEnquiries() {
  const [rows] = await pool.query(
    `SELECT e.*, p.title AS painting_title, p.slug AS painting_slug
       FROM enquiries e LEFT JOIN paintings p ON p.id = e.painting_id
      ORDER BY e.id DESC LIMIT 500`,
  );
  return rows;
}
