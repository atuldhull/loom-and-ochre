import path from 'node:path';
import express from 'express';
import multer from 'multer';
import * as db from './lib/db.js';
import { savePhoto, editPhoto, removePhotoFiles, smallName, UPLOADS_DIR } from './lib/images.js';
import { sendEnquiryEmail } from './lib/mail.js';
import { passwordOk, setLoginCookie, clearLoginCookie, isLoggedIn, limiter } from './lib/auth.js';

const SITE = {
  name: 'PREETISINGHARTS',
  artist: 'Preeti Singh',
  email: process.env.PUBLIC_EMAIL || 'preetisingharts@gmail.com',
  instagram: process.env.INSTAGRAM_URL || 'https://www.instagram.com/preetisingharts/',
  youtube: process.env.YOUTUBE_URL || 'https://www.youtube.com/@preetisingharts',
  handle: process.env.SOCIAL_HANDLE || 'preetisingharts',
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 8 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)),
});

// Changes on every restart/deploy, so browsers fetch the new CSS and JS instead of a cached copy.
const ASSET_VERSION = Date.now().toString(36);

const enquiryLimit = limiter(5, 60 * 60 * 1000);
const loginLimit = limiter(10, 15 * 60 * 1000);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function slugify(text) {
  return text.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .trim().replace(/[\s_-]+/g, '-').slice(0, 100) || 'painting';
}

export function createApp() {
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.resolve('views'));
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    // Preview copies (e.g. on Render) stay out of Google until the real launch.
    if (process.env.NOINDEX === 'true') res.set('X-Robots-Tag', 'noindex, nofollow');
    res.locals.site = SITE;
    res.locals.assetVersion = ASSET_VERSION;
    res.locals.path = req.path;
    res.locals.money = (n) => `$${Number(n).toLocaleString('en-US')}`;
    res.locals.size = (p) => `${Number(p.width_in)} × ${Number(p.height_in)} in`;
    res.locals.small = (file) => `/uploads/${smallName(file)}`;
    next();
  });

  app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '30d' }));
  app.use(express.static(path.resolve('public'), { maxAge: '1d' }));
  app.use(express.urlencoded({ extended: false, limit: '50kb' }));

  // ---------- Public pages ----------

  app.get('/', async (req, res) => {
    const all = await db.listPaintings();
    const featured = all.filter((p) => p.featured && p.status === 'available');
    const hero = featured[0] || all.find((p) => p.status === 'available') || all[0] || null;
    const picks = (featured.length > 1 ? featured : all).filter((p) => p !== hero).slice(0, 6);
    res.render('home', { title: null, hero, picks });
  });

  app.get('/shop', async (req, res) => {
    const styles = await db.listShopStyles();
    const style = styles.includes(req.query.style) ? req.query.style : null;
    const paintings = await db.listPaintings({ style });
    res.render('shop', { title: style ? `${style} paintings` : 'Shop', paintings, style, styles });
  });

  app.get('/painting/:slug', async (req, res, next) => {
    const painting = await db.getPaintingBySlug(req.params.slug);
    if (!painting) return next();
    res.render('painting', { title: painting.title, painting, form: {}, errors: [] });
  });

  for (const page of ['about', 'buying', 'privacy', 'terms']) {
    const titles = { about: 'About', buying: 'How buying works', privacy: 'Privacy', terms: 'Terms' };
    app.get(`/${page}`, (req, res) => res.render(page, { title: titles[page] }));
  }

  app.get('/contact', (req, res) => res.render('contact', { title: 'Contact', form: {}, errors: [] }));

  app.post('/enquire', async (req, res) => {
    const form = {
      name: String(req.body.name || '').trim().slice(0, 120),
      email: String(req.body.email || '').trim().slice(0, 200),
      phone: String(req.body.phone || '').trim().slice(0, 40),
      message: String(req.body.message || '').trim().slice(0, 3000),
    };
    const painting = req.body.painting_id ? await db.getPaintingById(Number(req.body.painting_id)) : null;

    // Bots fill the hidden "website" field; pretend it worked and drop it.
    if (req.body.website) return res.redirect(303, '/thank-you');

    const errors = [];
    if (!EMAIL_RE.test(form.email)) errors.push('Please enter a valid email address.');
    if (!form.message) errors.push('Please write a short message.');
    if (!errors.length && !enquiryLimit(req.ip)) errors.push('Too many messages in a short time. Please try again in an hour, or email me directly.');

    if (errors.length) {
      res.status(400);
      if (painting && painting.status !== 'hidden') {
        return res.render('painting', { title: painting.title, painting, form, errors });
      }
      return res.render('contact', { title: 'Contact', form, errors });
    }

    await db.saveEnquiry({ paintingId: painting?.id, ...form });
    try {
      await sendEnquiryEmail({ ...form, painting });
    } catch (err) {
      console.error('Enquiry saved, but the email failed:', err.message);
    }
    res.redirect(303, '/thank-you');
  });

  app.get('/thank-you', (req, res) => res.render('thank-you', { title: 'Thank you' }));

  // ---------- Admin ----------

  app.use('/admin', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex');
    // Refuse form posts that come from another website.
    const origin = req.get('origin');
    if (req.method === 'POST' && origin && new URL(origin).host !== req.get('host')) {
      return res.status(403).send('Forbidden');
    }
    if (req.path === '/login') return next();
    if (!isLoggedIn(req)) return res.redirect(303, '/admin/login');
    next();
  });

  app.get('/admin/login', (req, res) => res.render('admin/login', { title: 'Sign in', error: null }));

  app.post('/admin/login', (req, res) => {
    if (!loginLimit(req.ip)) {
      return res.status(429).render('admin/login', { title: 'Sign in', error: 'Too many tries. Wait 15 minutes.' });
    }
    if (!passwordOk(req.body.password)) {
      return res.status(401).render('admin/login', { title: 'Sign in', error: 'Wrong password.' });
    }
    setLoginCookie(req, res);
    res.redirect(303, '/admin');
  });

  app.post('/admin/logout', (req, res) => {
    clearLoginCookie(res);
    res.redirect(303, '/');
  });

  app.get('/admin', async (req, res) => {
    const paintings = await db.listAllPaintings();
    res.render('admin/index', { title: 'Admin', paintings, saved: req.query.saved });
  });

  app.get('/admin/enquiries', async (req, res) => {
    res.render('admin/enquiries', { title: 'Enquiries', enquiries: await db.listEnquiries() });
  });

  function readPaintingForm(body, styleNames) {
    const data = {
      title: String(body.title || '').trim(),
      slug: slugify(String(body.slug || body.title || '')),
      subtitle: String(body.subtitle || '').trim(),
      style: String(body.style || ''),
      medium: String(body.medium || '').trim(),
      width_in: Number(body.width_in),
      height_in: Number(body.height_in),
      price_usd: Math.round(Number(body.price_usd)),
      description: String(body.description || '').trim(),
      story: String(body.story || '').trim(),
      inspiration: String(body.inspiration || '').trim(),
      status: String(body.status || 'available'),
      featured: body.featured ? 1 : 0,
      sort_order: Math.round(Number(body.sort_order) || 0),
    };
    const errors = [];
    if (!data.title) errors.push('Title is required.');
    if (!styleNames.includes(data.style)) errors.push('Pick a style.');
    if (!(data.price_usd > 0)) errors.push('Price must be a number above 0.');
    if (!(data.width_in > 0) || !(data.height_in > 0)) errors.push('Width and height must be numbers above 0 (inches).');
    if (!db.STATUSES.includes(data.status)) errors.push('Pick a status.');
    return { data, errors };
  }

  async function storeUploads(paintingId, slug, title, files) {
    for (const f of files || []) {
      const saved = await savePhoto(f.buffer, slug);
      await db.addPhoto(paintingId, { ...saved, alt: title });
    }
  }

  const styleNames = async () => (await db.listStyles()).map((s) => s.name);

  app.get('/admin/paintings/new', async (req, res) => {
    res.render('admin/edit', { title: 'Add a painting', painting: { status: 'available', photos: [] }, errors: [], styles: await styleNames() });
  });

  app.post('/admin/paintings/new', upload.array('photos', 8), async (req, res) => {
    const { data, errors } = readPaintingForm(req.body, await styleNames());
    if (errors.length) {
      return res.status(400).render('admin/edit', { title: 'Add a painting', painting: { ...data, photos: [] }, errors, styles: await styleNames() });
    }
    data.slug = await freeSlug(data.slug);
    const id = await db.createPainting(data);
    await storeUploads(id, data.slug, data.title, req.files);
    res.redirect(303, `/admin/paintings/${id}?saved=1`);
  });

  async function freeSlug(slug, ownId = null) {
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? slug : `${slug}-${n}`;
      const found = await db.getPaintingBySlug(candidate, { includeHidden: true });
      if (!found || found.id === ownId) return candidate;
    }
  }

  app.get('/admin/paintings/:id', async (req, res, next) => {
    const painting = await db.getPaintingById(Number(req.params.id));
    if (!painting) return next();
    res.render('admin/edit', { title: `Edit: ${painting.title}`, painting, errors: [], styles: await styleNames(), saved: req.query.saved });
  });

  app.post('/admin/paintings/:id', upload.array('photos', 8), async (req, res, next) => {
    const existing = await db.getPaintingById(Number(req.params.id));
    if (!existing) return next();
    const { data, errors } = readPaintingForm(req.body, await styleNames());
    if (errors.length) {
      return res.status(400).render('admin/edit', { title: `Edit: ${existing.title}`, painting: { ...existing, ...data }, errors, styles: await styleNames() });
    }
    data.slug = await freeSlug(data.slug, existing.id);
    await db.updatePainting(existing.id, data);
    await storeUploads(existing.id, data.slug, data.title, req.files);
    res.redirect(303, `/admin/paintings/${existing.id}?saved=1`);
  });

  app.post('/admin/paintings/:id/status', async (req, res) => {
    if (db.STATUSES.includes(req.body.status)) await db.setStatus(Number(req.params.id), req.body.status);
    res.redirect(303, '/admin?saved=1');
  });

  app.post('/admin/paintings/:id/delete', async (req, res) => {
    const painting = await db.getPaintingById(Number(req.params.id));
    if (painting) {
      for (const ph of painting.photos) await removePhotoFiles(ph.file);
      await db.deletePainting(painting.id);
    }
    res.redirect(303, '/admin?saved=1');
  });

  app.post('/admin/photos/:id/delete', async (req, res, next) => {
    const photo = await db.getPhoto(Number(req.params.id));
    if (!photo) return next();
    await db.deletePhoto(photo.id);
    await removePhotoFiles(photo.file);
    res.redirect(303, `/admin/paintings/${photo.painting_id}?saved=1`);
  });

  app.post('/admin/photos/:id/main', async (req, res, next) => {
    const photo = await db.getPhoto(Number(req.params.id));
    if (!photo) return next();
    await db.makeMainPhoto(photo);
    res.redirect(303, `/admin/paintings/${photo.painting_id}?saved=1`);
  });

  // Styles list: add or remove the styles offered in the painting form.
  app.get('/admin/styles', async (req, res) => {
    res.render('admin/styles', { title: 'Styles', styles: await db.listStyles(), error: null, saved: req.query.saved });
  });

  app.post('/admin/styles', async (req, res) => {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const existing = await db.listStyles();
    let error = null;
    if (!name) error = 'Type a style name.';
    else if (existing.some((s) => s.name.toLowerCase() === name.toLowerCase())) error = `“${name}” is already in the list.`;
    if (error) return res.status(400).render('admin/styles', { title: 'Styles', styles: existing, error });
    await db.addStyle(name);
    res.redirect(303, '/admin/styles?saved=1');
  });

  app.post('/admin/styles/:id/delete', async (req, res) => {
    if (!(await db.deleteStyle(Number(req.params.id)))) {
      return res.status(400).render('admin/styles', { title: 'Styles', styles: await db.listStyles(), error: 'That style is used by a painting. Change those paintings to another style first.' });
    }
    res.redirect(303, '/admin/styles?saved=1');
  });

  // Photo tools: rotate, crop, replace, description.
  async function photoAndPainting(req) {
    const photo = await db.getPhoto(Number(req.params.id));
    return photo ? { photo, painting: await db.getPaintingById(photo.painting_id) } : {};
  }
  const backTo = (photo) => `/admin/paintings/${photo.painting_id}?saved=1#photo-${photo.id}`;

  app.post('/admin/photos/:id/rotate', async (req, res, next) => {
    const { photo, painting } = await photoAndPainting(req);
    if (!photo) return next();
    const angle = req.body.dir === 'left' ? -90 : 90;
    await db.updatePhotoFile(photo.id, await editPhoto(photo.file, painting.slug, (img) => img.rotate(angle)));
    res.redirect(303, backTo(photo));
  });

  app.get('/admin/photos/:id/crop', async (req, res, next) => {
    const { photo, painting } = await photoAndPainting(req);
    if (!photo) return next();
    res.render('admin/crop', { title: `Crop photo: ${painting.title}`, photo, painting });
  });

  app.post('/admin/photos/:id/crop', async (req, res, next) => {
    const { photo, painting } = await photoAndPainting(req);
    if (!photo) return next();
    // The crop box arrives as fractions (0 to 1) of the photo's width and height.
    const [x, y, w, h] = ['x', 'y', 'w', 'h'].map((k) => Number(req.body[k]));
    const ok = [x, y, w, h].every(Number.isFinite) && x >= 0 && y >= 0 && w > 0.02 && h > 0.02
      && x + w <= 1.0001 && y + h <= 1.0001;
    if (!ok) return res.status(400).render('admin/crop', { title: `Crop photo: ${painting.title}`, photo, painting, error: 'Draw a box on the photo first.' });
    const box = {
      left: Math.round(x * photo.width),
      top: Math.round(y * photo.height),
      width: Math.min(Math.round(w * photo.width), photo.width - Math.round(x * photo.width)),
      height: Math.min(Math.round(h * photo.height), photo.height - Math.round(y * photo.height)),
    };
    await db.updatePhotoFile(photo.id, await editPhoto(photo.file, painting.slug, (img) => img.extract(box)));
    res.redirect(303, backTo(photo));
  });

  app.post('/admin/photos/:id/replace', upload.single('photo'), async (req, res, next) => {
    const { photo, painting } = await photoAndPainting(req);
    if (!photo) return next();
    if (req.file) {
      const saved = await savePhoto(req.file.buffer, painting.slug);
      await db.updatePhotoFile(photo.id, saved);
      await removePhotoFiles(photo.file);
    }
    res.redirect(303, backTo(photo));
  });

  app.post('/admin/photos/:id/alt', async (req, res, next) => {
    const photo = await db.getPhoto(Number(req.params.id));
    if (!photo) return next();
    await db.updatePhotoAlt(photo.id, String(req.body.alt || '').trim().slice(0, 400));
    res.redirect(303, backTo(photo));
  });

  // ---------- Errors ----------

  app.use((req, res) => res.status(404).render('404', { title: 'Page not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).render('500', { title: 'Something went wrong' });
  });

  return app;
}
