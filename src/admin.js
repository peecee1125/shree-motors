// Admin area under /admin: needs the normal sign-in and, on top, the admin password (ADMIN_PASSWORD).
// The admin session is a separate signed cookie that only goes to /admin pages and lasts an hour.
import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import { readCookie, setCookie, clearCookie } from './cookies.js';
import { seal, unseal } from './signed-token.js';
import { listBackups, verifyBackup, backupInBackground, isBackupRunning, snapshotPath } from './backup.js';
import { SCHEMA_VERSION } from './db.js';
import { cleanLabel } from './passkeys.js';
import { REPORTS, findReport, reportParams, toCsv } from './reports.js';
import { createAdminViews } from './admin-views.js';
import { photoSender } from './photos.js';
import { parseId } from './format.js';

const COOKIE = 'sm_admin';
const ADMIN_MS = 60 * 60 * 1000;
const REPORT_ROWS_SHOWN = 500;
const STARTED_AT = new Date().toISOString();
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version;

// Fixed messages shown after an action (?done=...), so nothing from the address bar is echoed back.
const NOTICES = {
  backup_done: { ok: true, text: 'Backup done.' },
  backup_incomplete: { ok: false, text: 'Backup saved, but some photo files are missing from the photos folder. '
    + 'Tap Check on the newest backup to see which.' },
  backup_failed: { ok: false, text: 'The backup failed. See the app log in Portainer.' },
  restored: { ok: true, text: 'Backup restored. The previous database was saved as a "before-restore" backup.' },
  renamed: { ok: true, text: 'Name saved.' },
  signed_out: { ok: true, text: 'That phone is signed out.' },
  passkey_added: { ok: true, text: 'Passkey added ✔ This phone can now sign in with fingerprint or Face ID.' },
  passkey_removed: { ok: true, text: 'Passkey removed.' },
  undeleted: { ok: true, text: 'Bill brought back.' },
};

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

// sendHtml(res, html, status) is the app's page sender; getDb() the open database (it changes after a restore).
export function createAdmin({ config, repo, getDb, auth, views, sendHtml: send, passkeys, restore }) {
  const adminViews = createAdminViews({ views, timeZone: config.timeZone });
  const key = config.adminPassword && sha256(`${config.sessionSecret}:admin:${config.adminPassword}`);
  const cookieOpts = { path: '/admin', sameSite: 'Strict' };
  // The grant is tied to this workshop session, so it ends with it (sign-out, revoked phone, removed passkey).
  const sessionDigest = (token) => sha256(token).toString('base64url');
  const issueCookie = (req, res, exp, token = auth.sessionToken(req)) => setCookie(req, res, COOKIE,
    seal(key, { exp, session: sessionDigest(token) }), { ...cookieOpts, maxAge: Math.max(0, Math.ceil((exp - Date.now()) / 1000)) });
  const leave = (req, res) => clearCookie(req, res, COOKIE, cookieOpts);

  function grantExpiry(req) {
    if (!key) return null;
    const data = unseal(readCookie(req, COOKIE), key);
    return data && data.exp > Date.now() && data.session === sessionDigest(auth.sessionToken(req)) ? data.exp : null;
  }

  const ctxOf = (req) => ({ t: req.t, lang: req.lang, path: req.originalUrl });
  const notice = (req) => NOTICES[req.query.done] ?? null;
  const router = express.Router();

  // ---- Entering and leaving ----
  router.get('/admin', (req, res, next) => {
    if (grantExpiry(req) !== null) return next();
    send(res, adminViews.login(ctxOf(req), { configured: Boolean(key) }));
  });

  router.post('/admin/login', (req, res) => {
    const fail = (status, error) => send(res, adminViews.login(ctxOf(req), { configured: Boolean(key), error }), status);
    if (!key) return fail(404);
    if (auth.isLockedOut(req.ip)) return fail(429, 'Too many wrong passwords. Try again in 15 minutes.');
    const attempt = String(req.body?.password ?? '');
    if (!crypto.timingSafeEqual(sha256(attempt), sha256(config.adminPassword))) {
      auth.recordFailure(req.ip);
      return fail(401, 'Wrong admin password.');
    }
    auth.clearFailures(req.ip);
    issueCookie(req, res, Date.now() + ADMIN_MS);
    res.redirect(303, '/admin');
  });

  router.post('/admin/logout', (req, res) => {
    leave(req, res);
    res.redirect(303, '/backup');
  });

  // Everything else under /admin needs the admin session.
  router.use('/admin', (req, res, next) => {
    if (grantExpiry(req) !== null) return next();
    if (req.method === 'GET') return res.redirect(303, '/admin');
    if (req.is('application/json')) return res.status(403).set('Cache-Control', 'no-store').json({ error: 'admin_required' });
    res.status(403).set('Cache-Control', 'no-store').send('Admin password needed');
  });

  const notFound = (req, res) => send(res, views.notFound({ ...ctxOf(req), msg: null, error: null }), 404);
  // Finds the :id in the address with `lookup` and puts it on req[name]; unknown ids are Not found.
  const loadBy = (name, lookup) => (req, res, next) => {
    const id = parseId(req.params.id);
    req[name] = id && lookup(id);
    if (!req[name]) return notFound(req, res);
    next();
  };

  // ---- System ----
  router.get('/admin', (req, res) => {
    const disk = (name, dir) => {
      try {
        const s = fs.statfsSync(dir);
        return { name, path: dir, free: s.bavail * s.bsize, size: s.blocks * s.bsize };
      } catch (err) {
        return { name, path: dir, error: err.code || 'unavailable' };
      }
    };
    const fileSize = (f) => (fs.existsSync(f) ? fs.statSync(f).size : 0);
    send(res, adminViews.system(ctxOf(req), {
      notice: notice(req),
      info: {
        version: VERSION,
        schema: SCHEMA_VERSION,
        node: process.version,
        startedAt: STARTED_AT,
        counts: repo.counts(),
        db: { bytes: fileSize(config.dbFile) + fileSize(`${config.dbFile}-wal`) },
        disks: [disk('Database', config.dataDir), disk('Photos', config.photosDir), disk('Backups', config.backupDir)],
        lastBackup: listBackups(config)[0] ?? null,
        backupHour: config.backupHour,
        settings: config,
      },
    }));
  });

  // ---- Backups ----
  const loadBackup = (req, res, next) => {
    req.backup = listBackups(config).find((b) => b.name === req.params.name);
    if (!req.backup) return notFound(req, res);
    next();
  };

  router.get('/admin/backups', (req, res) =>
    send(res, adminViews.backups(ctxOf(req), { backups: listBackups(config), running: isBackupRunning(), notice: notice(req) })));

  router.post('/admin/backups', async (req, res) => {
    try {
      const { missingPhotos } = await backupInBackground(config, 'manual');
      res.redirect(303, `/admin/backups?done=${missingPhotos.length ? 'backup_incomplete' : 'backup_done'}`);
    } catch (err) {
      console.error('Manual backup failed', err);
      res.redirect(303, '/admin/backups?done=backup_failed');
    }
  });

  router.post('/admin/backups/:name/verify', loadBackup, (req, res) => {
    let result;
    try {
      result = verifyBackup(config, req.backup.name);
    } catch (err) {
      return send(res, adminViews.backups(ctxOf(req), {
        backups: listBackups(config), running: isBackupRunning(),
        notice: { ok: false, text: `${req.backup.name} cannot be used: ${err.message}` },
      }));
    }
    send(res, adminViews.verifyResult(ctxOf(req), { result }));
  });

  router.get('/admin/backups/:name/download', loadBackup, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.download(snapshotPath(config, req.backup.name), req.backup.name);
  });

  router.get('/admin/backups/:name/restore', loadBackup, (req, res) =>
    send(res, adminViews.restoreConfirm(ctxOf(req), { backup: req.backup })));

  router.post('/admin/backups/:name/restore', loadBackup, (req, res) => {
    const again = (error) => send(res, adminViews.restoreConfirm(ctxOf(req), { backup: req.backup, error }), 400);
    if (String(req.body?.confirm ?? '').trim().toUpperCase() !== 'RESTORE') return again('Type RESTORE to confirm.');
    if (isBackupRunning()) return again('A backup is running. Wait a minute and try again.');
    try {
      restore(req.backup.name);
    } catch (err) {
      console.error('Restore failed', err);
      return again(`Restore failed, nothing was changed: ${err.message}`);
    }
    res.redirect(303, '/admin/backups?done=restored');
  });

  // ---- Reports ----
  router.get('/admin/reports', (req, res) => send(res, adminViews.reports(ctxOf(req), { reports: REPORTS })));

  router.get('/admin/reports/:file', (req, res) => {
    const [, id, csv] = /^([a-z-]+)(\.csv)?$/.exec(req.params.file) ?? [];
    const report = findReport(id);
    if (!report) return notFound(req, res);
    const ctx = { timeZone: config.timeZone };
    const params = reportParams(report, req.query, ctx);
    const baseUrl = config.publicUrl || `${req.protocol}://${req.host}`;
    const rows = report.run(getDb(), { ...ctx, baseUrl, params });
    if (!csv) return send(res, adminViews.report(ctxOf(req), { report, params, rows, limit: REPORT_ROWS_SHOWN }));
    const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone }).format(new Date());
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="shree-motors-${report.id}-${stamp}.csv"`,
      'Cache-Control': 'no-store',
    }).send(toCsv(report.columns, rows));
  });

  // ---- Phones (devices) ----
  const loadDevice = loadBy('device', (id) => repo.getDevice(id));

  router.get('/admin/devices', (req, res) =>
    send(res, adminViews.devices(ctxOf(req), { devices: repo.listDevices(), current: req.deviceId, notice: notice(req) })));

  router.post('/admin/devices/:id/rename', loadDevice, (req, res) => {
    const label = cleanLabel(req.body?.label);
    if (label) repo.renameDevice(req.device.id, label);
    res.redirect(303, '/admin/devices?done=renamed');
  });

  router.get('/admin/devices/:id/signout', loadDevice, (req, res) =>
    send(res, adminViews.signOutDevice(ctxOf(req), { device: req.device, isCurrent: req.device.id === req.deviceId })));

  router.post('/admin/devices/:id/signout', loadDevice, (req, res) => {
    repo.signOutDevice(req.device.id, { removePasskeys: req.body?.remove_passkeys === '1' });
    if (req.device.id !== req.deviceId) return res.redirect(303, '/admin/devices?done=signed_out');
    auth.logout(req, res);
    leave(req, res);
    res.redirect(303, '/login?msg=signed_out');
  });

  // ---- Passkeys ----
  router.get('/admin/passkeys', (req, res) => send(res, adminViews.passkeys(ctxOf(req), {
    passkeys: repo.listPasskeys(), current: auth.session(req)?.pk, notice: notice(req),
  })));

  router.use(passkeys.admin);

  const loadPasskey = loadBy('passkey', (id) => repo.getPasskey(id));
  router.get('/admin/passkeys/:id/remove', loadPasskey, (req, res) => send(res, adminViews.removePasskey(ctxOf(req), {
    passkey: req.passkey, isCurrent: auth.session(req)?.pk === req.passkey.id,
  })));
  router.post('/admin/passkeys/:id/remove', loadPasskey, (req, res) => {
    const isCurrent = auth.session(req)?.pk === req.passkey.id;
    repo.deletePasskey(req.passkey.id);
    if (!isCurrent) return res.redirect(303, '/admin/passkeys?done=passkey_removed');
    // Removing this phone's own passkey signs it out, like removing any other phone's.
    auth.logout(req, res);
    leave(req, res);
    res.redirect(303, '/login?msg=passkey_removed');
  });

  // ---- Deleted bills ----
  const loadDeleted = loadBy('bill', (id) => repo.getDeletedBill(id));
  router.get('/admin/deleted', (req, res) =>
    send(res, adminViews.deleted(ctxOf(req), { bills: repo.deletedBills(), notice: notice(req) })));
  router.get('/admin/deleted/:id', loadDeleted, (req, res) => send(res, adminViews.deletedBill(ctxOf(req), { bill: req.bill })));
  router.post('/admin/deleted/:id/undelete', loadDeleted, (req, res) => {
    repo.undeleteBill(req.bill.id, req.deviceId);
    res.redirect(303, '/admin/deleted?done=undeleted');
  });

  // Photos of any bill, deleted or not.
  const sendPhoto = photoSender({
    photosDir: config.photosDir, lookup: (id) => repo.photoIncludingDeleted(id), cacheControl: 'private, no-store',
  });
  router.get('/admin/photos/:id', sendPhoto(false));
  router.get('/admin/photos/:id/thumb', sendPhoto(true));

  return {
    router,
    clearCookie: leave,
    rebindSession(req, res, token) {
      // Registration changes the workshop session, but must not extend the owner's original hour.
      const exp = grantExpiry(req);
      if (exp !== null) issueCookie(req, res, exp, token);
    },
  };
}
