import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { openDb, createRepo, SCHEMA_VERSION } from './db.js';
import { createAuth, parseCookies } from './auth.js';
import { translator, LANGS, hasKey } from './i18n.js';
import { createViews } from './views.js';
import { normalizeReg, isValidReg } from './reg.js';
import { createBackup, backupInBackground, listBackups, restoreBackup } from './backup.js';
import { createDevices } from './devices.js';
import { hashFile } from './photo-hash.js';
import { createPasskeyRoutes } from './passkeys.js';
import { createAdmin } from './admin.js';
import { DatabaseSync } from 'node:sqlite';

// Phones convert every photo to JPEG before upload. HEIC (iPhone format) is refused because only Apple
// browsers can show it.
const ALLOWED_TYPES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};
const PUBLIC_DIR = path.join(import.meta.dirname, '..', 'public');

// Adds ?v=<file version> to /static CSS/JS links so phones fetch updated files right away
// instead of a copy cached before the app was updated.
function versionAssets(html) {
  return html.replace(/(["'])\/static\/([\w.-]+\.(?:css|js))\1/g, (m, q, file) => {
    try {
      const st = fs.statSync(path.join(PUBLIC_DIR, file));
      return `${q}/static/${file}?v=${Math.round(st.mtimeMs).toString(36)}${st.size.toString(36)}${q}`;
    } catch {
      return m;
    }
  });
}

const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/');
const todayIn = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

export function createApp(config) {
  const open = () => openDb(config.dbFile, {
    timeZone: config.timeZone,
    beforeUpgrade: (conn, from, to) => {
      const { name } = createBackup(config, { kind: 'before-upgrade', db: conn });
      console.log(`Upgrading the database (schema ${from} to ${to}); saved a backup first: ${name}`);
    },
  });
  let db = open();
  let restoreGeneration = 0;
  // Everything holds this one repo object; a restore swaps in a new database behind it.
  const repo = createRepo(db);
  const identifyDevice = createDevices(repo);
  const auth = createAuth(config, {
    passkeyExists: (id) => Boolean(repo.getPasskey(id)),
    deviceFor: identifyDevice,
    currentDevice: identifyDevice.lookup,
    signedOutAt: (d) => repo.getDevice(d)?.signed_out_at ?? null,
  });
  const passkeys = createPasskeyRoutes({ config, repo, auth,
    onRegistered: (req, res, token) => admin.rebindSession(req, res, token) });
  const views = createViews(config);
  const app = express();
  const isValidBillDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d))
    && d <= todayIn(config.timeZone) && d >= '1990-01-01';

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
    msg: ['saved', 'updated', 'deleted', 'backup_done', 'signed_out', 'passkey_removed'].includes(req.query.msg) ? req.query.msg : null,
    error: hasKey(`err_${req.query.error}`) ? req.query.error : null,
    ...extra,
  });
  const send = (res, html, status = 200) =>
    res.status(status).set('Cache-Control', 'no-store').type('html').send(versionAssets(html));
  const admin = createAdmin({ config, repo, getDb: () => db, auth, views, sendHtml: send, passkeys, restore });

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

  app.use(passkeys.open);

  app.post('/logout', (req, res) => {
    auth.logout(req, res);
    admin.clearCookie(req, res);
    res.redirect(303, '/login?msg=signed_out');
  });

  // Everything below requires sign-in.
  app.use((req, res, next) => {
    if (auth.isLoggedIn(req)) return next();
    if (req.method === 'GET') return res.redirect(303, '/login');
    res.status(401).send('Unauthorized');
  });
  app.use((req, res, next) => {
    req.deviceId = identifyDevice(req, res);
    req.restoreGeneration = restoreGeneration;
    next();
  });

  app.get('/', (req, res) => send(res, views.home(ctx(req))));
  app.get('/logout', (req, res) => send(res, views.signOut(ctx(req))));

  app.get('/add', (req, res) => {
    const reg = normalizeReg(req.query.reg);
    send(res, views.addBill(ctx(req), { reg, today: todayIn(config.timeZone), maxPhotos: config.maxPhotosPerBill }));
  });

  const MAX_THUMB_BYTES = 512 * 1024;
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        const month = new Date().toISOString().slice(0, 7).replace('-', '/');
        const dir = path.join(config.photosDir, month);
        fs.mkdir(dir, { recursive: true }, (err) => cb(err, dir));
      },
      filename: (req, file, cb) => {
        const suffix = file.fieldname === 'thumbs' ? '-thumb' : '';
        cb(null, crypto.randomUUID() + suffix + ALLOWED_TYPES[file.mimetype]);
      },
    }),
    limits: { fileSize: config.maxPhotoMb * 1024 * 1024, files: config.maxPhotosPerBill * 2, fields: 10 },
    fileFilter: (req, file, cb) => {
      const ok = file.fieldname === 'thumbs' ? file.mimetype === 'image/jpeg' : ALLOWED_TYPES[file.mimetype];
      if (ok) return cb(null, true);
      cb(Object.assign(new Error('bad type'), { code: 'BAD_TYPE' }));
    },
  }).fields([
    { name: 'photos', maxCount: config.maxPhotosPerBill },
    { name: 'thumbs', maxCount: config.maxPhotosPerBill },
  ]);

  // The phone sends a small "thumb-<n>.jpg" for each photo; pair them up by n and drop anything unusable.
  function pairThumbs(photos, thumbs) {
    const byIndex = new Map();
    for (const t of thumbs) {
      const m = /^thumb-(\d+)\.jpg$/.exec(t.originalname);
      if (m && t.size <= MAX_THUMB_BYTES && !byIndex.has(Number(m[1]))) byIndex.set(Number(m[1]), t);
    }
    const used = new Set();
    const paired = photos.map((f, i) => {
      const t = byIndex.get(i);
      if (t) used.add(t);
      return {
        filePath: path.relative(config.photosDir, f.path),
        mimeType: f.mimetype,
        size: f.size,
        thumbPath: t ? path.relative(config.photosDir, t.path) : null,
      };
    });
    return { paired, unused: thumbs.filter((t) => !used.has(t)) };
  }

  const removeFiles = (files) => files.forEach((f) => fs.rm(f.path, { force: true }, () => {}));

  app.post('/bills', (req, res) => {
    upload(req, res, async (err) => {
      const photos = req.files?.photos || [];
      const thumbs = req.files?.thumbs || [];
      const reg = normalizeReg(req.body?.reg);
      const billDate = String(req.body?.bill_date || '').trim();
      const clientId = /^[\w-]{8,64}$/.test(req.body?.client_id ?? '') ? req.body.client_id : null;
      const alreadySaved = () => {
        const id = repo.billIdForClientId(clientId);
        if (!id) return false;
        removeFiles([...photos, ...thumbs]);
        res.redirect(303, `/bills/${id}?msg=saved`);
        return true;
      };
      const fail = (code) => {
        removeFiles([...photos, ...thumbs]);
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
      if (req.restoreGeneration !== restoreGeneration) return fail('restored');
      if (alreadySaved()) return;
      if (!isValidReg(reg)) return fail('reg');
      if (!photos.length) return fail('photo');
      if (billDate && !isValidBillDate(billDate)) return fail('date');

      try {
        const { paired, unused } = pairThumbs(photos, thumbs);
        for (const [i, f] of photos.entries()) paired[i].sha256 = await hashFile(f.path);
        if (req.restoreGeneration !== restoreGeneration) return fail('restored');
        const id = repo.createBill(reg, billDate || null, todayIn(config.timeZone), paired,
          { clientId, deviceId: req.deviceId });
        removeFiles(unused);
        res.redirect(303, `/bills/${id}?msg=saved`);
      } catch (e) {
        if (alreadySaved()) return; // the same upload arrived twice at the same moment
        console.error('Saving bill failed', e);
        fail('network');
      }
    });
  });

  // Lets the Add Bill page warn before saving a second bill for the same car on the same day.
  app.get('/api/same-day', (req, res) => {
    const reg = normalizeReg(req.query.reg);
    const date = String(req.query.date || '') || todayIn(config.timeZone);
    if (!isValidReg(reg) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ count: 0 });
    res.set('Cache-Control', 'no-store').json({ count: repo.countSameDay(reg, date) });
  });

  app.get('/search', (req, res) => {
    const q = normalizeReg(req.query.q);
    if (!q) return send(res, views.search(ctx(req), { q, recent: repo.recentBills(10) }));
    if (q.length < 4) return send(res, views.search(ctx(req, { error: 'short' }), { q }));
    const cars = repo.findCars(q);
    // Go straight to the car when there's only one match, or when the full number was typed exactly.
    const direct = cars.length === 1 ? cars[0] : cars.find((c) => c.reg_no === q);
    if (direct) return res.redirect(303, `/cars/${encodeURIComponent(direct.reg_no)}`);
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
    repo.updateReg(req.bill.id, reg, req.deviceId);
    res.redirect(303, `/bills/${req.bill.id}?msg=updated`);
  });
  app.get('/bills/:id/delete', loadBill, (req, res) => send(res, views.deleteBill(ctx(req), { bill: req.bill })));
  app.post('/bills/:id/delete', loadBill, (req, res) => {
    repo.deleteBill(req.bill.id, req.deviceId);
    const remaining = repo.billsForReg(req.bill.reg_no).length;
    res.redirect(303, remaining ? `/cars/${encodeURIComponent(req.bill.reg_no)}?msg=deleted` : '/search?msg=deleted');
  });

  app.get('/bills/:id/pages/:n', loadBill, (req, res) => {
    const n = Number(req.params.n);
    const photo = req.bill.photos.find((p) => p.position === n);
    if (!photo) return send(res, views.notFound(ctx(req)), 404);
    send(res, views.viewer(ctx(req), { bill: req.bill, photo }));
  });

  const sendPhoto = (thumb) => (req, res) => {
    const photo = /^\d+$/.test(req.params.id) && repo.getPhoto(Number(req.params.id));
    if (!photo) return res.status(404).send('Not found');
    const useThumb = thumb && photo.thumb_path;
    const file = path.resolve(config.photosDir, useThumb ? photo.thumb_path : photo.file_path);
    if (!file.startsWith(config.photosDir + path.sep)) return res.status(404).send('Not found');
    res.set({ 'Content-Type': useThumb ? 'image/jpeg' : photo.mime_type, 'Cache-Control': 'private, max-age=86400' });
    res.sendFile(file, (err) => err && !res.headersSent && res.status(404).send('Not found'));
  };
  app.get('/photos/:id', sendPhoto(false));
  // Small version for lists; older bills without one fall back to the full photo.
  app.get('/photos/:id/thumb', sendPhoto(true));

  app.get('/backup', (req, res) => send(res, views.backup(ctx(req), { backups: listBackups(config).slice(0, 5) })));
  app.post('/backup', async (req, res) => {
    try {
      await backupInBackground(config, 'manual');
      res.redirect(303, '/backup?msg=backup_done');
    } catch (e) {
      console.error('Manual backup failed', e);
      res.redirect(303, '/backup?error=backup');
    }
  });

  // Passkeys are managed in Admin now.
  app.get('/passkeys', (req, res) => res.redirect(303, '/admin/passkeys'));

  app.use(admin.router);

  app.use((req, res) => send(res, views.notFound(ctx(req)), 404));

  app.db = db;
  app.repo = repo;
  app.passkeyChallenges = passkeys.challenges;
  app.close = () => db.close();
  return app;

  // Validate the staged restore before closing the live connection. In-flight uploads must retry.
  function restore(name) {
    const snapshot = new DatabaseSync(path.join(config.backupDir, 'snapshots', name), { readOnly: true });
    let version;
    try {
      version = snapshot.prepare('PRAGMA user_version').get().user_version;
    } finally {
      snapshot.close();
    }
    if (version > SCHEMA_VERSION) throw new Error('that backup is from a newer version of the app');
    let closed = false;
    let keepRollback = false;
    const rollback = `${config.dbFile}.rollback`;
    const reconnect = () => {
      db = open();
      Object.assign(repo, createRepo(db));
      app.db = db;
    };
    try {
      const result = restoreBackup(config, name, { force: true, db, beforeReplace: () => {
        fs.rmSync(rollback, { force: true });
        db.prepare('VACUUM INTO ?').run(rollback);
        db.close();
        closed = true;
      } });
      reconnect();
      restoreGeneration++;
      return result;
    } catch (err) {
      if (closed) {
        try {
          try { db.close(); } catch {}
          for (const ext of ['-wal', '-shm']) fs.rmSync(config.dbFile + ext, { force: true });
          fs.renameSync(rollback, config.dbFile);
          reconnect();
        } catch (recoveryError) {
          keepRollback = true;
          throw new Error(`Restore recovery failed; the before-restore backup is retained: ${recoveryError.message}`,
            { cause: err });
        }
      }
      throw err;
    } finally {
      if (!keepRollback) fs.rmSync(rollback, { force: true });
    }
  }
}
