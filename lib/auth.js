import crypto from 'node:crypto';

// One owner, one password (ADMIN_PASSWORD). The login cookie is signed with SESSION_SECRET.
const COOKIE = 'psa_admin';
const DAYS = 14;

function sign(value) {
  return crypto.createHmac('sha256', process.env.SESSION_SECRET).update(value).digest('hex');
}

function same(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function passwordOk(given) {
  return Boolean(process.env.ADMIN_PASSWORD) && same(given || '', process.env.ADMIN_PASSWORD);
}

export function setLoginCookie(req, res) {
  const expires = Date.now() + DAYS * 864e5;
  res.cookie(COOKIE, `${expires}.${sign(String(expires))}`, {
    httpOnly: true,
    sameSite: 'strict',
    secure: req.secure,
    maxAge: DAYS * 864e5,
    path: '/admin',
  });
}

export function clearLoginCookie(res) {
  res.clearCookie(COOKIE, { path: '/admin' });
}

export function isLoggedIn(req) {
  const raw = (req.headers.cookie || '')
    .split(';').map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`));
  if (!raw) return false;
  const [expires, mac] = decodeURIComponent(raw.slice(COOKIE.length + 1)).split('.');
  return Boolean(mac) && same(mac, sign(expires)) && Number(expires) > Date.now();
}

// Small in-memory limiter: at most `max` hits per `windowMs` for each key (IP address).
export function limiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    list.push(now);
    hits.set(key, list);
    return list.length <= max;
  };
}
