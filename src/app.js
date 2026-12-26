import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { openDb, createRepo } from './db.js';
import { createAuth, parseCookies } from './auth.js';
import { translator, LANGS, hasKey } from './i18n.js';
import { createViews } from './views.js';
import { normalizeReg, isValidReg } from './reg.js';

const ALLOWED_TYPES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
};
const PUBLIC_DIR = path.join(import.meta.dirname, '..', 'public');

const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/');
const todayIn = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

export function createApp(config) {
  const db = openDb(config.dbFile);
  const repo = createRepo(db);
  const auth = createAuth(config);
  const views = createViews(config);
  const app = express();

  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; form-action 'self'",
    });
    const lang = parseCookies(req.headers.cookie).sm_lang;
    req.lang = LANGS.includes(lang) ? lang : config.defaultLang;
    req.t = translator(req.lang);
    next();
  });

  // Reject cross-site form posts (SameSite=Lax covers most cases; this covers the rest).
  app.use((req, res, next) => {
    if (req.method !== 'POST' || !req.headers.origin) return next();
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    try {
      if (new URL(req.headers.origin).host === host) return next();
    } catch {}
    res.status(403).send('Forbidden');
  });

  app.use('/static', express.static(PUBLIC_DIR, { maxAge: '1h' }));
  app.get('/healthz', (req, res) => res.type('text').send('ok'));
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));

  const ctx = (req, extra = {}) => ({
    t: req.t,
    lang: req.lang,
    path: req.originalUrl,
    msg: ['saved', 'updated', 'deleted'].includes(req.query.msg) ? req.query.msg : null,
    error: hasKey(`err_${req.query.error}`) ? req.query.error : null,
    ...extra,
  });
  const send = (res, html, status = 200) => res.status(status).set('Cache-Control', 'no-store').type('html').send(html);

  app.get('/lang/:lang', (req, res) => {
    const lang = LANGS.includes(req.params.lang) ? req.params.lang : config.defaultLang;
    res.append('Set-Cookie', `sm_lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`);
    res.redirect(303, safeNext(req.query.next));
  });

  app.get('/login', (req, res) => {
    if (auth.isLoggedIn(req)) return res.redirect(303, '/');
    send(res, views.login(ctx(req)));
  });

  app.post('/login', (req, res) => {
    if (auth.isLockedOut(req.ip)) return send(res, views.login(ctx(req, { error: 'locked' })), 429);
    if (!auth.checkPassword(req.ip, req.body?.password)) {
      return send(res, views.login(ctx(req, { error: 'password' })), 401);
    }
    auth.login(req, res);
    res.redirect(303, '/');
  });

  app.post('/logout', (req, res) => {
    auth.logout(req, res);
    res.redirect(303, '/login');
  });

  // Everything below requires sign-in.
  app.use((req, res, next) => {
    if (auth.isLoggedIn(req)) return next();
    if (req.method === 'GET') return res.redirect(303, '/login');
    res.status(401).send('Unauthorized');
  });

  app.get('/', (req, res) => send(res, views.home(ctx(req))));

  app.get('/add', (req, res) => {
    const reg = normalizeReg(req.query.reg);
    send(res, views.addBill(ctx(req), { reg, today: todayIn(config.timeZone), maxPhotos: config.maxPhotosPerBill }));
  });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        const month = new Date().toISOString().slice(0, 7).replace('-', '/');
        const dir = path.join(config.photosDir, month);
        fs.mkdir(dir, { recursive: true }, (err) => cb(err, dir));
      },
      filename: (req, file, cb) => cb(null, crypto.randomUUID() + ALLOWED_TYPES[file.mimetype]),
    }),
    limits: { fileSize: config.maxPhotoMb * 1024 * 1024, files: config.maxPhotosPerBill, fields: 10 },
    fileFilter: (req, file, cb) => {
      if (ALLOWED_TYPES[file.mimetype]) return cb(null, true);
      cb(Object.assign(new Error('bad type'), { code: 'BAD_TYPE' }));
    },
  }).array('photos', config.maxPhotosPerBill);

  app.post('/bills', (req, res) => {
    upload(req, res, (err) => {
      const files = req.files || [];
      const cleanup = () => files.forEach((f) => fs.rm(f.path, { force: true }, () => {}));
      const reg = normalizeReg(req.body?.reg);
      const billDate = String(req.body?.bill_date || '').trim();
      const fail = (code) => {
        cleanup();
        const qs = new URLSearchParams({ error: code, reg });
        res.redirect(303, `/add?${qs}`);
      };

      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return fail('photo_size');
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return fail('photo_count');
        if (err.code === 'BAD_TYPE') return fail('photo_type');
        console.error('Upload failed', err);
        return fail('network');
      }
      if (!isValidReg(reg)) return fail('reg');
      if (!files.length) return fail('photo');
      if (billDate && (!/^\d{4}-\d{2}-\d{2}$/.test(billDate) || isNaN(Date.parse(billDate))
        || billDate > todayIn(config.timeZone) || billDate < '1990-01-01')) {
        return fail('date');
      }

      try {
        const id = repo.createBill(reg, billDate || null, files.map((f) => ({
          filePath: path.relative(config.photosDir, f.path),
          mimeType: f.mimetype,
          size: f.size,
        })));
        res.redirect(303, `/bills/${id}?msg=saved`);
      } catch (e) {
        console.error('Saving bill failed', e);
        fail('network');
      }
    });
  });

  app.get('/search', (req, res) => {
    const q = normalizeReg(req.query.q);
    if (!q) return send(res, views.search(ctx(req), { q, recent: repo.recentBills(10) }));
    if (q.length < 4) return send(res, views.search(ctx(req, { error: 'short' }), { q }));
    const cars = repo.findCars(q);
    if (cars.length === 1) return res.redirect(303, `/cars/${encodeURIComponent(cars[0].reg_no)}`);
    send(res, views.search(ctx(req), { q, cars }));
  });

  app.get('/cars/:reg', (req, res) => {
    const reg = normalizeReg(req.params.reg);
    const bills = repo.billsForReg(reg);
    if (!bills.length) return res.redirect(303, `/search?q=${encodeURIComponent(reg)}`);
    send(res, views.car(ctx(req), { reg, bills }));
  });

  const loadBill = (req, res, next) => {
    const bill = /^\d+$/.test(req.params.id) && repo.getBill(Number(req.params.id));
    if (!bill) return send(res, views.notFound(ctx(req)), 404);
    req.bill = bill;
    next();
  };

  app.get('/bills/:id', loadBill, (req, res) => send(res, views.bill(ctx(req), { bill: req.bill })));
  app.get('/bills/:id/edit', loadBill, (req, res) => send(res, views.editBill(ctx(req), { bill: req.bill })));
  app.post('/bills/:id/edit', loadBill, (req, res) => {
    const reg = normalizeReg(req.body?.reg);
    if (!isValidReg(reg)) {
      return send(res, views.editBill(ctx(req, { error: 'reg' }), { bill: req.bill, reg }), 400);
    }
    repo.updateReg(req.bill.id, reg);
    res.redirect(303, `/bills/${req.bill.id}?msg=updated`);
  });
  app.get('/bills/:id/delete', loadBill, (req, res) => send(res, views.deleteBill(ctx(req), { bill: req.bill })));
  app.post('/bills/:id/delete', loadBill, (req, res) => {
    repo.deleteBill(req.bill.id);
    const remaining = repo.billsForReg(req.bill.reg_no).length;
    res.redirect(303, remaining ? `/cars/${encodeURIComponent(req.bill.reg_no)}?msg=deleted` : '/search?msg=deleted');
  });

  app.get('/photos/:id', (req, res) => {
    const photo = /^\d+$/.test(req.params.id) && repo.getPhoto(Number(req.params.id));
    if (!photo) return res.status(404).send('Not found');
    const file = path.resolve(config.photosDir, photo.file_path);
    if (!file.startsWith(config.photosDir + path.sep)) return res.status(404).send('Not found');
    res.set({ 'Content-Type': photo.mime_type, 'Cache-Control': 'private, max-age=86400' });
    res.sendFile(file, (err) => err && !res.headersSent && res.status(404).send('Not found'));
  });

  app.use((req, res) => send(res, views.notFound(ctx(req)), 404));

  app.close = () => db.close();
  return app;
}
