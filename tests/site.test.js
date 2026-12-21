// End-to-end tests against a real MariaDB/MySQL test database.
// Needs TEST_DB_* settings (see README); uses its own database and a temporary uploads folder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';

process.env.DB_HOST = process.env.TEST_DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.TEST_DB_PORT || '33306';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'psa_test';
process.env.DB_USER = process.env.TEST_DB_USER || 'psa';
process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD || 'psapw';
process.env.UPLOADS_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'psa-uploads-'));
process.env.ADMIN_PASSWORD = 'test-password';
process.env.SESSION_SECRET = 'test-secret';
delete process.env.SMTP_HOST;

const { pool } = await import('../lib/db.js');
const { ensureSchema, seedIfEmpty } = await import('../lib/setup.js');
const { createApp } = await import('../app.js');
const sharp = (await import('sharp')).default;

let server;
let base;

before(async () => {
  await pool.query('DROP TABLE IF EXISTS enquiries, photos, paintings, styles');
  await ensureSchema();
  assert.equal(await seedIfEmpty(), 11);
  assert.equal(await seedIfEmpty(), 0, 'seeding twice must not duplicate paintings');
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await pool.end();
  await fs.rm(process.env.UPLOADS_DIR, { recursive: true, force: true });
});

const get = (p, opts = {}) => fetch(base + p, { redirect: 'manual', ...opts });
const post = (p, data, opts = {}) => fetch(base + p, {
  method: 'POST',
  redirect: 'manual',
  body: data instanceof FormData ? data : new URLSearchParams(data),
  ...opts,
});
const count = async (table) => (await pool.query(`SELECT COUNT(*) AS n FROM ${table}`))[0][0].n;

async function login() {
  const res = await post('/admin/login', { password: 'test-password' });
  assert.equal(res.status, 303);
  return res.headers.get('set-cookie').split(';')[0];
}

test('public pages load', async () => {
  for (const p of ['/', '/shop', '/about', '/buying', '/contact', '/privacy', '/terms', '/thank-you']) {
    const res = await get(p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  }
  assert.equal((await get('/no-such-page')).status, 404);
  assert.equal((await get('/painting/no-such-painting')).status, 404);
});

test('shop lists all 11 paintings and filters by style', async () => {
  const all = await (await get('/shop')).text();
  assert.equal((all.match(/<article class="card/g) || []).length, 11);
  const gond = await (await get('/shop?style=Gond')).text();
  assert.equal((gond.match(/<article class="card/g) || []).length, 2);
  assert.match(gond, /The Big Fish/);
  assert.doesNotMatch(gond, /Saraswati/);
  const unknown = await (await get('/shop?style=Nonsense')).text();
  assert.equal((unknown.match(/<article class="card/g) || []).length, 11, 'unknown style shows everything');
});

test('painting page shows price, size, inspiration and the enquiry form', async () => {
  const html = await (await get('/painting/the-big-fish-gond')).text();
  assert.match(html, /\$190/);
  assert.match(html, /12 × 15.5 in/);
  assert.match(html, /Inspiration/);
  assert.match(html, /name="painting_id"/);
  const res = await get('/uploads/' + html.match(/\/uploads\/([^"]+\.jpg)/)[1]);
  assert.equal(res.status, 200, 'the photo is served');
});

test('home page shows a featured painting and the buying steps', async () => {
  const html = await (await get('/')).text();
  assert.match(html, /Tree of Life with Peacocks/);
  assert.match(html, /How buying works/);
});

test('an enquiry is saved and the visitor sees the thank-you page', async () => {
  const [[p]] = await pool.query("SELECT id FROM paintings WHERE slug = 'the-big-fish-gond'");
  const res = await post('/enquire', { painting_id: p.id, name: 'Ann', email: 'ann@example.com', phone: '555', message: 'Is it available?' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/thank-you');
  const [[row]] = await pool.query('SELECT * FROM enquiries ORDER BY id DESC LIMIT 1');
  assert.equal(row.email, 'ann@example.com');
  assert.equal(row.painting_id, p.id);
  assert.ok(Math.abs(row.created_at - Date.now()) < 120000, 'saved time is correct (no time-zone shift)');
});

test('a bad enquiry is refused with a clear message and keeps what was typed', async () => {
  const before = await count('enquiries');
  const res = await post('/enquire', { email: 'not-an-email', message: '' , name: 'Bob' });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /valid email/);
  assert.match(html, /short message/);
  assert.match(html, /value="Bob"/);
  assert.equal(await count('enquiries'), before);
});

test('spam bots that fill the hidden field are dropped silently', async () => {
  const before = await count('enquiries');
  const res = await post('/enquire', { email: 'bot@example.com', message: 'buy pills', website: 'http://spam' });
  assert.equal(res.status, 303);
  assert.equal(await count('enquiries'), before);
});

test('admin pages need the password', async () => {
  for (const p of ['/admin', '/admin/enquiries', '/admin/paintings/new']) {
    const res = await get(p);
    assert.equal(res.status, 303, p);
    assert.equal(res.headers.get('location'), '/admin/login');
  }
  assert.equal((await post('/admin/login', { password: 'wrong' })).status, 401);
  assert.equal((await get('/admin', { headers: { cookie: 'psa_admin=9999999999999.forged' } })).status, 303);
  const cookie = await login();
  assert.equal((await get('/admin', { headers: { cookie } })).status, 200);
});

test('admin form posts from another website are refused', async () => {
  const cookie = await login();
  const res = await post('/admin/paintings/1/status', { status: 'hidden' }, { headers: { cookie, origin: 'https://evil.example' } });
  assert.equal(res.status, 403);
  const [[p]] = await pool.query('SELECT status FROM paintings WHERE id = 1');
  assert.equal(p.status, 'available');
});

test('enquiry text is shown safely in admin (no script injection)', async () => {
  await post('/enquire', { email: 'x@example.com', message: '<script>alert(1)</script>' });
  const cookie = await login();
  const html = await (await get('/admin/enquiries', { headers: { cookie } })).text();
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert/);
});

test('admin can add a painting with photos, edit it, sell it, hide it and delete it', async () => {
  const cookie = await login();
  const jpg = await sharp({ create: { width: 1200, height: 1600, channels: 3, background: '#a64b2a' } }).jpeg().toBuffer();

  // Missing fields are refused.
  const bad = new FormData();
  bad.append('title', '');
  assert.equal((await post('/admin/paintings/new', bad, { headers: { cookie } })).status, 400);

  const form = new FormData();
  for (const [k, v] of Object.entries({ title: 'Test Peacock', subtitle: 'A test', style: 'Madhubani', price_usd: '275', width_in: '11', height_in: '14', medium: 'Ink on paper', inspiration: 'Peacocks', description: 'Desc', story: '', status: 'available', sort_order: '0' })) form.append(k, v);
  form.append('photos', new Blob([jpg], { type: 'image/jpeg' }), 'one.jpg');
  form.append('photos', new Blob([jpg], { type: 'image/jpeg' }), 'two.jpg');
  const created = await post('/admin/paintings/new', form, { headers: { cookie } });
  assert.equal(created.status, 303);
  const id = Number(created.headers.get('location').match(/paintings\/(\d+)/)[1]);

  let page = await (await get('/painting/test-peacock')).text();
  assert.match(page, /\$275/);
  assert.match(page, /11 × 14 in/);
  assert.equal((page.match(/class="thumb"/g) || []).length, 2);
  const [photos] = await pool.query('SELECT * FROM photos WHERE painting_id = ? ORDER BY sort_order', [id]);
  assert.equal(photos.length, 2);
  assert.ok(photos[0].width <= 1800 && photos[0].height <= 1800, 'photos are resized');

  // Same title again gets its own web address.
  const dup = new FormData();
  for (const [k, v] of Object.entries({ title: 'Test Peacock', style: 'Gond', price_usd: '100', width_in: '5', height_in: '5', status: 'hidden' })) dup.append(k, v);
  const dupRes = await post('/admin/paintings/new', dup, { headers: { cookie } });
  assert.equal(dupRes.status, 303);
  assert.equal((await get('/painting/test-peacock-2')).status, 404, 'hidden paintings are not public');

  // Make the second photo the main one, then delete the first.
  await post(`/admin/photos/${photos[1].id}/main`, {}, { headers: { cookie } });
  const [[main]] = await pool.query('SELECT id FROM photos WHERE painting_id = ? ORDER BY sort_order LIMIT 1', [id]);
  assert.equal(main.id, photos[1].id);
  await post(`/admin/photos/${photos[0].id}/delete`, {}, { headers: { cookie } });
  assert.equal((await pool.query('SELECT * FROM photos WHERE painting_id = ?', [id]))[0].length, 1);
  await assert.rejects(fs.access(path.join(process.env.UPLOADS_DIR, photos[0].file)), 'deleted photo file is removed');

  // Edit the price.
  const edit = new FormData();
  for (const [k, v] of Object.entries({ title: 'Test Peacock', slug: 'test-peacock', style: 'Madhubani', price_usd: '300', width_in: '11', height_in: '14', status: 'available' })) edit.append(k, v);
  assert.equal((await post(`/admin/paintings/${id}`, edit, { headers: { cookie } })).status, 303);
  assert.match(await (await get('/painting/test-peacock')).text(), /\$300/);

  // Sold: shows "Sold", no enquiry form, listed after available paintings.
  await post(`/admin/paintings/${id}/status`, { status: 'sold' }, { headers: { cookie } });
  page = await (await get('/painting/test-peacock')).text();
  assert.match(page, /Sold/);
  assert.doesNotMatch(page, /name="painting_id"/);
  const shop = await (await get('/shop')).text();
  assert.ok(shop.lastIndexOf('Test Peacock') > shop.indexOf('Dashavatar'), 'sold paintings come last');

  // Hidden: gone from the site.
  await post(`/admin/paintings/${id}/status`, { status: 'hidden' }, { headers: { cookie } });
  assert.equal((await get('/painting/test-peacock')).status, 404);
  assert.doesNotMatch(await (await get('/shop')).text(), /Test Peacock/);

  // Delete for good.
  await post(`/admin/paintings/${id}/delete`, {}, { headers: { cookie } });
  assert.equal((await pool.query('SELECT * FROM paintings WHERE id = ?', [id]))[0].length, 0);
});

test('enquiries are limited to 5 an hour from one address', async () => {
  // Earlier tests sent 2 valid enquiries from this address.
  const statuses = [];
  for (let i = 0; i < 5; i++) {
    statuses.push((await post('/enquire', { email: `r${i}@example.com`, message: 'hi' })).status);
  }
  assert.deepEqual(statuses, [303, 303, 303, 400, 400]);
});

test('after the disk is wiped (Render free plan), starting photos are rebuilt on start', async () => {
  const { restoreSeedPhotos } = await import('../lib/setup.js');
  await fs.rm(process.env.UPLOADS_DIR, { recursive: true, force: true });
  assert.equal((await get('/uploads/the-big-fish-gond-seed.jpg')).status, 404);
  assert.equal(await restoreSeedPhotos(), 11);
  assert.equal((await get('/uploads/the-big-fish-gond-seed.jpg')).status, 200);
  assert.equal((await get('/uploads/the-big-fish-gond-seed-sm.jpg')).status, 200);
  assert.equal(await restoreSeedPhotos(), 0, 'nothing to do when the photos are there');
});

test('preview mode keeps the site out of search engines', async () => {
  process.env.NOINDEX = 'true';
  try {
    assert.equal((await get('/')).headers.get('x-robots-tag'), 'noindex, nofollow');
  } finally {
    delete process.env.NOINDEX;
  }
  assert.equal((await get('/')).headers.get('x-robots-tag'), null);
});

test('admin can rotate, crop, replace and describe a photo', async () => {
  const cookie = await login();
  const jpg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#3e6b4f' } }).jpeg().toBuffer();
  const form = new FormData();
  for (const [k, v] of Object.entries({ title: 'Photo Tools Test', style: 'Gond', price_usd: '100', width_in: '10', height_in: '8', status: 'hidden' })) form.append(k, v);
  form.append('photos', new Blob([jpg], { type: 'image/jpeg' }), 'p.jpg');
  const id = Number((await post('/admin/paintings/new', form, { headers: { cookie } })).headers.get('location').match(/paintings\/(\d+)/)[1]);
  const photo = async () => (await pool.query('SELECT * FROM photos WHERE painting_id = ?', [id]))[0][0];
  const exists = (f) => fs.access(path.join(process.env.UPLOADS_DIR, f)).then(() => true, () => false);

  let before = await photo();
  assert.deepEqual([before.width, before.height], [1200, 800]);

  // Rotate right: width and height swap, a new file name, the old file is gone.
  let res = await post(`/admin/photos/${before.id}/rotate`, { dir: 'right' }, { headers: { cookie } });
  assert.equal(res.status, 303);
  let after = await photo();
  assert.deepEqual([after.width, after.height], [800, 1200]);
  assert.notEqual(after.file, before.file);
  assert.equal(await exists(before.file), false);
  assert.equal(await exists(after.file), true);

  // Rotate left brings it back.
  await post(`/admin/photos/${after.id}/rotate`, { dir: 'left' }, { headers: { cookie } });
  after = await photo();
  assert.deepEqual([after.width, after.height], [1200, 800]);

  // The crop page shows the photo; a crop keeps the chosen part.
  const page = await (await get(`/admin/photos/${after.id}/crop`, { headers: { cookie } })).text();
  assert.match(page, /data-crop/);
  before = after;
  res = await post(`/admin/photos/${after.id}/crop`, { x: '0.25', y: '0.25', w: '0.5', h: '0.5' }, { headers: { cookie } });
  assert.equal(res.status, 303);
  after = await photo();
  assert.deepEqual([after.width, after.height], [600, 400]);
  assert.equal(await exists(before.file), false);

  // A missing or impossible crop box is refused.
  assert.equal((await post(`/admin/photos/${after.id}/crop`, { x: '0.9', y: '0', w: '0.5', h: '0.5' }, { headers: { cookie } })).status, 400);
  assert.equal((await post(`/admin/photos/${after.id}/crop`, {}, { headers: { cookie } })).status, 400);

  // Replace with a new photo.
  before = after;
  const other = await sharp({ create: { width: 500, height: 700, channels: 3, background: '#c9a227' } }).jpeg().toBuffer();
  const rep = new FormData();
  rep.append('photo', new Blob([other], { type: 'image/jpeg' }), 'new.jpg');
  assert.equal((await post(`/admin/photos/${after.id}/replace`, rep, { headers: { cookie } })).status, 303);
  after = await photo();
  assert.deepEqual([after.width, after.height], [500, 700]);
  assert.equal(after.id, before.id, 'same photo slot keeps its place');
  assert.equal(await exists(before.file), false);

  // Description.
  await post(`/admin/photos/${after.id}/alt`, { alt: 'A golden test square' }, { headers: { cookie } });
  assert.equal((await photo()).alt, 'A golden test square');

  // Photo tools need the password too.
  assert.equal((await post(`/admin/photos/${after.id}/rotate`, { dir: 'left' })).status, 303);
  assert.deepEqual([(await photo()).width, (await photo()).height], [500, 700], 'not rotated without signing in');

  await post(`/admin/paintings/${id}/delete`, {}, { headers: { cookie } });
});

test('the owner manages the style list; the shop only shows styles with paintings', async () => {
  const cookie = await login();
  let page = await (await get('/admin/styles', { headers: { cookie } })).text();
  for (const s of ['Madhubani', 'Kalamkari', 'Warli', 'Pattachitra', 'Watercolor', 'Contemporary']) assert.match(page, new RegExp(s));

  // Shop filter: Gond has paintings, Kalamkari has none yet.
  let shop = await (await get('/shop')).text();
  assert.match(shop, /\?style=Gond/);
  assert.doesNotMatch(shop, /\?style=Kalamkari/);

  // Add a new style; duplicates (any capitals) and empty names are refused.
  assert.equal((await post('/admin/styles', { name: 'Phad' }, { headers: { cookie } })).status, 303);
  assert.equal((await post('/admin/styles', { name: 'phad' }, { headers: { cookie } })).status, 400);
  assert.equal((await post('/admin/styles', { name: '  ' }, { headers: { cookie } })).status, 400);
  assert.match(await (await get('/admin/paintings/new', { headers: { cookie } })).text(), /<option >Phad<\/option>/);

  // A painting in the new style makes it appear in the shop filter.
  const form = new FormData();
  for (const [k, v] of Object.entries({ title: 'Phad Test', style: 'Phad', price_usd: '120', width_in: '10', height_in: '10', status: 'available' })) form.append(k, v);
  const id = Number((await post('/admin/paintings/new', form, { headers: { cookie } })).headers.get('location').match(/paintings\/(\d+)/)[1]);
  shop = await (await get('/shop?style=Phad')).text();
  assert.equal((shop.match(/<article class="card/g) || []).length, 1);

  // A style in use cannot be removed; an unused one can.
  const [[phad]] = await pool.query("SELECT id FROM styles WHERE name = 'Phad'");
  assert.equal((await post(`/admin/styles/${phad.id}/delete`, {}, { headers: { cookie } })).status, 400);
  await post(`/admin/paintings/${id}/delete`, {}, { headers: { cookie } });
  assert.equal((await post(`/admin/styles/${phad.id}/delete`, {}, { headers: { cookie } })).status, 303);
  assert.equal((await pool.query("SELECT * FROM styles WHERE name = 'Phad'"))[0].length, 0);

  // A style not in the list is refused when saving a painting.
  const bad = new FormData();
  for (const [k, v] of Object.entries({ title: 'Bad style', style: 'Nonsense', price_usd: '1', width_in: '1', height_in: '1', status: 'hidden' })) bad.append(k, v);
  assert.equal((await post('/admin/paintings/new', bad, { headers: { cookie } })).status, 400);
});

test('every page has a Home tab and the studio email, Instagram and YouTube links', async () => {
  for (const p of ['/', '/shop', '/about', '/contact', '/painting/the-big-fish-gond']) {
    const html = await (await get(p)).text();
    assert.match(html, /<a href="\/"[^>]*>Home<\/a>/, `${p} has Home`);
    assert.match(html, /mailto:preetisingharts@gmail\.com/, `${p} has email`);
    assert.match(html, /https:\/\/www\.instagram\.com\/preetisingharts\//, `${p} has Instagram`);
    assert.match(html, /https:\/\/www\.youtube\.com\/@preetisingharts/, `${p} has YouTube`);
  }
  assert.match(await (await get('/')).text(), /<a href="\/" aria-current="page">Home<\/a>/, 'Home is marked on the home page');
});

test('the site states the no-returns policy and promises no return window', async () => {
  for (const p of ['/about', '/buying', '/terms', '/painting/the-big-fish-gond']) {
    const html = await (await get(p)).text();
    assert.match(html, /[Aa]ll sales are final/, `${p} says all sales are final`);
    assert.doesNotMatch(html, /14 days|refund in full|for any reason/, `${p} has no old return promise`);
  }
});

test('contact links show icons with the handle, not the words "Instagram"/"YouTube"', async () => {
  const html = await (await get('/contact')).text();
  const social = html.match(/<ul class="social">[\s\S]*?<\/ul>/g);
  assert.equal(social.length, 2, 'on the contact page and in the footer');
  for (const block of social) {
    assert.equal((block.match(/<svg class="icon"/g) || []).length, 3);
    assert.equal((block.match(/<\/span>@preetisingharts/g) || []).length, 2);
    assert.match(block, /preetisingharts@gmail\.com/);
  }
});
