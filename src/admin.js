// Admin area under /admin: needs the normal sign-in and, on top, the admin password (ADMIN_PASSWORD).
// The admin session is a separate signed cookie that only goes to /admin pages and lasts an hour.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { parseCookies } from './auth.js';
import { listBackups, verifyBackup, backupInBackground, isBackupRunning } from './backup.js';
import { SCHEMA_VERSION } from './db.js';
import { cleanLabel } from './passkeys.js';
import { REPORTS, findReport, reportParams, toCsv } from './reports.js';
import { createAdminViews } from './admin-views.js';

const COOKIE = 'sm_admin';
const ADMIN_MS = 60 * 60 * 1000;
const REPORT_ROWS_SHOWN = 500;
const STARTED_AT = new Date().toISOString();
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version;

// Fixed messages shown after an action (?done=...), so nothing from the address bar is echoed back.
const NOTICES = {
  backup_done: { ok: true, text: 'Backup done.' },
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
export function createAdmin({ config, repo, getDb, auth, views, sendHtml, passkeys, restore }) {
  const adminViews = createAdminViews({ views, timeZone: config.timeZone });
  const key = config.adminPassword && sha256(`${config.sessionSecret}:admin:${config.adminPassword}`);
  const sign = (payload) => crypto.createHmac('sha256', key).update(payload).digest('base64url');
  const cookie = (req, value, maxAgeSec) => [`${COOKIE}=${value}`, 'Path=/admin', 'HttpOnly', 'SameSite=Strict',
    `Max-Age=${maxAgeSec}`, ...(req.secure ? ['Secure'] : [])].join('; ');
  const sessionToken = (req) => parseCookies(req.headers.cookie).sm_session ?? '';
  const issueCookie = (req, res, exp, token = sessionToken(req)) => {
    const payload = Buffer.from(JSON.stringify({ exp, session: sha256(token).toString('base64url') })).toString('base64url');
    res.append('Set-Cookie', cookie(req, `${payload}.${sign(payload)}`, Math.max(0, Math.ceil((exp - Date.now()) / 1000))));
  };

  function isAdmin(req) {
    if (!key) return false;
    const token = parseCookies(req.headers.cookie)[COOKIE];
    const [payload, sig, extra] = String(token ?? '').split('.');
    if (!payload || !sig || extra !== undefined) return false;
    const expected = sign(payload);
    if (Buffer.byteLength(sig) !== Buffer.byteLength(expected)
      || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
      return data.exp > Date.now() && data.session === sha256(sessionToken(req)).toString('base64url');
    } catch {
      return false;
    }
  }

  const ctxOf = (req) => ({ t: req.t, lang: req.lang, path: req.originalUrl });
  const notice = (req) => NOTICES[req.query.done] ?? null;
  const send = sendHtml;
  const router = express.Router();

  // ---- Entering and leaving ----
  router.get('/admin', (req, res, next) => {
    if (isAdmin(req)) return next();
    send(res, (adminViews.login(ctxOf(req), { configured: Boolean(key) })));
  });

  router.post('/admin/login', (req, res) => {
    const fail = (status, error) =>
      send(res, (adminViews.login(ctxOf(req), { configured: Boolean(key), error })), status);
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
    res.append('Set-Cookie', cookie(req, '', 0));
    res.redirect(303, '/backup');
  });

  // Everything else under /admin needs the admin session.
  router.use('/admin', (req, res, next) => {
    if (isAdmin(req)) return next();
    if (req.method === 'GET') return res.redirect(303, '/admin');
    if (req.is('application/json')) return res.status(403).set('Cache-Control', 'no-store').json({ error: 'admin_required' });
    res.status(403).set('Cache-Control', 'no-store').send('Admin password needed');
  });

  const page = (res, html) => send(res, html);
  const notFound = (req, res) => send(res, (views.notFound({ ...ctxOf(req), msg: null, error: null })), 404);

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
    page(res, adminViews.system(ctxOf(req), {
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
    page(res, adminViews.backups(ctxOf(req), { backups: listBackups(config), running: isBackupRunning(), notice: notice(req) })));

  router.post('/admin/backups', async (req, res) => {
    try {
      await backupInBackground(config, 'manual');
      res.redirect(303, '/admin/backups?done=backup_done');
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
      return page(res, adminViews.backups(ctxOf(req), {
        backups: listBackups(config), running: isBackupRunning(),
        notice: { ok: false, text: `${req.backup.name} cannot be used: ${err.message}` },
      }));
    }
    page(res, adminViews.verifyResult(ctxOf(req), { result }));
  });

  router.get('/admin/backups/:name/download', loadBackup, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.download(path.join(config.backupDir, 'snapshots', req.backup.name), req.backup.name);
  });

  router.get('/admin/backups/:name/restore', loadBackup, (req, res) =>
    page(res, adminViews.restoreConfirm(ctxOf(req), { backup: req.backup })));

  router.post('/admin/backups/:name/restore', loadBackup, (req, res) => {
    const again = (error) => send(res, (adminViews.restoreConfirm(ctxOf(req), { backup: req.backup, error })), 400);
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
  router.get('/admin/reports', (req, res) => page(res, adminViews.reports(ctxOf(req), { reports: REPORTS })));

  router.get('/admin/reports/:file', (req, res) => {
    const [, id, csv] = /^([a-z-]+)(\.csv)?$/.exec(req.params.file) ?? [];
    const report = findReport(id);
    if (!report) return notFound(req, res);
    const ctx = { timeZone: config.timeZone };
    const params = reportParams(report, req.query, ctx);
    const baseUrl = config.publicUrl || `${req.protocol}://${req.host}`;
    const rows = report.run(getDb(), { ...ctx, baseUrl, params });
    if (!csv) return page(res, adminViews.report(ctxOf(req), { report, params, rows, limit: REPORT_ROWS_SHOWN }));
    const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone }).format(new Date());
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="shree-motors-${report.id}-${stamp}.csv"`,
      'Cache-Control': 'no-store',
    }).send(toCsv(report.columns, rows));
  });

  // ---- Phones (devices) ----
  const loadDevice = (req, res, next) => {
    req.device = /^\d+$/.test(req.params.id) && repo.getDevice(Number(req.params.id));
    if (!req.device) return notFound(req, res);
    next();
  };

  router.get('/admin/devices', (req, res) =>
    page(res, adminViews.devices(ctxOf(req), { devices: repo.listDevices(), current: req.deviceId, notice: notice(req) })));

  router.post('/admin/devices/:id/rename', loadDevice, (req, res) => {
    const label = cleanLabel(req.body?.label);
    if (label) repo.renameDevice(req.device.id, label);
    res.redirect(303, '/admin/devices?done=renamed');
  });

  router.get('/admin/devices/:id/signout', loadDevice, (req, res) =>
    page(res, adminViews.signOutDevice(ctxOf(req), { device: req.device, isCurrent: req.device.id === req.deviceId })));

  router.post('/admin/devices/:id/signout', loadDevice, (req, res) => {
    repo.signOutDevice(req.device.id, { removePasskeys: req.body?.remove_passkeys === '1' });
    if (req.device.id !== req.deviceId) return res.redirect(303, '/admin/devices?done=signed_out');
    auth.logout(req, res);
    res.append('Set-Cookie', cookie(req, '', 0));
    res.redirect(303, '/login?msg=signed_out');
  });

  // ---- Passkeys ----
  router.get('/admin/passkeys', (req, res) => page(res, adminViews.passkeys(ctxOf(req), {
    passkeys: repo.listPasskeys(), current: auth.session(req)?.pk, notice: notice(req),
  })));

  router.use(passkeys.admin);

  const loadPasskey = (req, res, next) => {
    req.passkey = /^\d+$/.test(req.params.id) && repo.getPasskey(Number(req.params.id));
    if (!req.passkey) return notFound(req, res);
    next();
  };
  router.get('/admin/passkeys/:id/remove', loadPasskey, (req, res) => page(res, adminViews.removePasskey(ctxOf(req), {
    passkey: req.passkey, isCurrent: auth.session(req)?.pk === req.passkey.id,
  })));
  router.post('/admin/passkeys/:id/remove', loadPasskey, (req, res) => {
    const isCurrent = auth.session(req)?.pk === req.passkey.id;
    repo.deletePasskey(req.passkey.id);
    if (!isCurrent) return res.redirect(303, '/admin/passkeys?done=passkey_removed');
    // Removing this phone's own passkey signs it out, like removing any other phone's.
    auth.logout(req, res);
    res.append('Set-Cookie', cookie(req, '', 0));
    res.redirect(303, '/login?msg=passkey_removed');
  });

  // ---- Deleted bills ----
  const loadDeleted = (req, res, next) => {
    req.bill = /^\d+$/.test(req.params.id) && repo.getDeletedBill(Number(req.params.id));
    if (!req.bill) return notFound(req, res);
    next();
  };
  router.get('/admin/deleted', (req, res) =>
    page(res, adminViews.deleted(ctxOf(req), { bills: repo.deletedBills(), notice: notice(req) })));
  router.get('/admin/deleted/:id', loadDeleted, (req, res) => page(res, adminViews.deletedBill(ctxOf(req), { bill: req.bill })));
  router.post('/admin/deleted/:id/undelete', loadDeleted, (req, res) => {
    repo.undeleteBill(req.bill.id, req.deviceId);
    res.redirect(303, '/admin/deleted?done=undeleted');
  });

  // Photos of any bill, deleted or not.
  const sendPhoto = (thumb) => (req, res) => {
    const photo = /^\d+$/.test(req.params.id) && repo.photoIncludingDeleted(Number(req.params.id));
    if (!photo) return res.status(404).send('Not found');
    const useThumb = thumb && photo.thumb_path;
    const file = path.resolve(config.photosDir, useThumb ? photo.thumb_path : photo.file_path);
    if (!file.startsWith(config.photosDir + path.sep)) return res.status(404).send('Not found');
    res.set({ 'Content-Type': useThumb ? 'image/jpeg' : photo.mime_type, 'Cache-Control': 'private, no-store' });
    res.sendFile(file, (err) => err && !res.headersSent && res.status(404).send('Not found'));
  };
  router.get('/admin/photos/:id', sendPhoto(false));
  router.get('/admin/photos/:id/thumb', sendPhoto(true));

  return {
    router,
    clearCookie: (req, res) => res.append('Set-Cookie', cookie(req, '', 0)),
    refreshSession(req, res) {
      if (!isAdmin(req)) return;
      const headers = res.getHeader('Set-Cookie') ?? [];
      const session = (Array.isArray(headers) ? headers : [headers]).findLast((c) => c.startsWith('sm_session='));
      if (!session) return;
      // Registration changes the workshop session, but must not extend the owner's original hour.
      const payload = parseCookies(req.headers.cookie)[COOKIE].split('.')[0];
      const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
      issueCookie(req, res, exp, parseCookies(session.split(';')[0]).sm_session);
    },
  };
}
