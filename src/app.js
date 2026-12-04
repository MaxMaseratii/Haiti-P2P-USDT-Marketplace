import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from './routes.js';
import { geoGuard, readToken } from './auth.js';
import { HttpError } from './errors.js';
import { config } from './config.js';
import { shareLinkPage } from './share.js';

// The visitor's real address. The site sits behind Cloudflare, so req.ip is a Cloudflare server
// (shared by thousands of people). Cloudflare puts the real one in CF-Connecting-IP.
export const clientIp = (req) => {
  const cf = String(req.headers['cf-connecting-ip'] || '').trim();
  return /^[0-9a-f.:]{3,45}$/i.test(cf) ? cf : (req.ip || 'x');
};
// Limit for the whole API: per logged-in person (many people in Haiti share one phone-company address),
// and per address for people who are not logged in. 600 calls per 5 minutes (the app polls every few seconds).
const seen = new Map();
function apiLimit(req, _res, next) {
  const h = String(req.headers.authorization || ''), tk = h.startsWith('Bearer ') ? readToken(h.slice(7)) : null;
  const ip = tk ? 'u:' + tk.uid : clientIp(req), now = Date.now();
  let e = seen.get(ip);
  if (!e || now - e.t > 300000) { e = { t: now, n: 0 }; seen.set(ip, e); }
  if (++e.n > config.apiRateLimit) return next(new HttpError(429, 'Too many requests. Slow down a little.', 'RATE'));
  if (seen.size > 50000) seen.clear();
  next();
}

export function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render and other hosts sit behind one proxy: use the real visitor IP
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()', // camera: ID photo and video
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self' https://abacus.jasoncameron.dev; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Cross-Origin-Opener-Policy': 'same-origin', // a page we open, or that opens us, cannot reach into this one
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    // Owner tools may be shown inside the owner dashboard on maxmaserati.com (and nowhere else).
    if (req.path === '/owner.html' || req.path === '/owner.js') {
      res.removeHeader('X-Frame-Options');
      res.set('Content-Security-Policy', res.get('Content-Security-Policy').replace("frame-ancestors 'none'", "frame-ancestors 'self' https://www.maxmaserati.com https://maxmaserati.com"));
    }
    next();
  });
  // Let the admin dashboard on maxmaserati.com call the API. Logins still need the owner code.
  app.use('/api', (req, res, next) => {
    const o = req.headers.origin;
    if (o && config.adminOrigins.includes(o)) {
      res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'authorization, content-type',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Max-Age': '600' });
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  });
  app.use('/api', apiLimit);
  // Big uploads are read into memory before the route runs. Without this, a stranger with no account
  // could post 26 MB again and again and fill the server. So: no valid login, no big body.
  const loggedIn = (req, _res, next) => {
    const h = String(req.headers.authorization || '');
    next(req.method === 'OPTIONS' || (h.startsWith('Bearer ') && readToken(h.slice(7))) ? undefined : new HttpError(401, 'Login needed', 'UNAUTHORIZED'));
  };
  app.use(['/api/orders/:id/evidence/upload', '/api/me/agent', '/api/me/posters', '/api/me/profile', '/api/kyc/file'], loggedIn);
  app.use('/api/orders/:id/evidence/upload', express.json({ limit: '8mb' }));
  app.use('/api/me/agent', express.json({ limit: '6mb' })); // the document that proves someone is a MonCash / NatCash agent
  app.use('/api/help/ask', express.json({ limit: '2500kb' })); // a help message can carry one picture of the screen
  app.use('/api/me/posters', express.json({ limit: '1mb' })); // business posters (made smaller in the browser first)
  app.use('/api/me/profile', express.json({ limit: '1mb' })); // profile photo + cover photo
  app.use('/api/kyc/file', express.raw({ type: () => true, limit: '26mb' })); // ID photos and video arrive as raw bytes
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', geoGuard, api);
  // Share links: ayitip2p.com/a/<ad id> -> preview card for social apps, then the ad in the app.
  app.get('/a/:id', (req, res, next) => shareLinkPage(req, res).catch(next));
  // The films are large. This link saves the file instead of playing it in the browser.
  const films = new Set(['ayiti-win-win.mp4', 'ayiti-win-win-fr.mp4']);
  const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
  app.get('/download/:name', (req, res, next) => {
    const name = path.basename(req.params.name);
    if (!films.has(name)) return next();
    res.download(path.join(publicDir, 'films', name), name, (err) => { if (err) next(err); });
  });
  // Pages, scripts and styles: the browser must check for a new version every time (cheap: 304 if unchanged).
  // Without this, phones keep an old copy for days and new features do not show after an update.
  // "Open in Binance": the Binance app browser gets a plain address with no "?" or "#" (those break its link format).
  // /bw/<one-time login code or ->/<exchange in progress, base64url> opens the Binance connect page.
  app.get(['/bw', '/bw/:h', '/bw/:h/:s'], (req, res) => {
    const ok = (v) => (/^[A-Za-z0-9_-]{1,4000}$/.test(v || '') ? v : '');
    const h = ok(req.params.h), sv = ok(req.params.s);
    const qs = new URLSearchParams();
    if (h && h !== '-') qs.set('h', h);
    if (sv) qs.set('s', sv.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (sv.length % 4)) % 4));
    const q = qs.toString();
    res.set('Cache-Control', 'no-store').redirect(302, '/' + (q ? '?' + q : '') + '#bw');
  });
  app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'), {
    setHeaders: (res, file) => { if (/\.(html|js|css|json)$/.test(file)) res.setHeader('Cache-Control', 'no-cache'); },
  }));

  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad JSON.', code: 'JSON' });
    // Database rule broke (illegal move, check constraint, etc.). Not a crash, but never leak details.
    if (err?.code && /^22/.test(err.code)) return res.status(400).json({ error: 'Something in the request is not valid.', code: 'BAD_INPUT' });
    if (err?.code && /^(23|P0)/.test(err.code)) {
      console.error('db rule:', err.message);
      return res.status(409).json({ error: 'That action is not allowed right now.', code: 'DB_RULE' });
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.', code: 'SERVER' });
  });
  return app;
}
