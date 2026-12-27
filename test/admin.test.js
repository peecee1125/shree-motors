import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { request } from 'node:http';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { toCsv, reportParams, findReport } from '../src/reports.js';
import { createAuthenticator } from './support/authenticator.js';

const PASSWORD = 'correct-horse';
const ADMIN_PASSWORD = 'admin-password-123';
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

async function startServer(t, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-admin-'));
  const config = loadConfig({ DATA_DIR: dir, APP_PASSWORD: PASSWORD, ADMIN_PASSWORD, ...env });
  const app = createApp(config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => {
    server.close();
    app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { app, config, base, phone: (ua) => createPhone(base, ua) };
}

// One browser with its own cookies.
function createPhone(base, ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) Safari/604.1') {
  const jar = new Map();
  const phone = {
    jar,
    async req(p, { form, headers, ...opts } = {}) {
      const res = await fetch(base + p, {
        redirect: 'manual',
        ...opts,
        ...(form && { method: 'POST', body: new URLSearchParams(form) }),
        headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), 'user-agent': ua, ...headers },
      });
      for (const c of res.headers.getSetCookie()) {
        const [pair, ...attrs] = c.split(';');
        const [k, v] = pair.split('=');
        if (v === '' || attrs.some((a) => a.trim() === 'Max-Age=0')) jar.delete(k);
        else jar.set(k, v);
      }
      return res;
    },
    page: async (p) => (await phone.req(p)).text(),
    async login() {
      assert.equal((await phone.req('/login', { form: { password: PASSWORD } })).status, 303);
    },
    async admin(password = ADMIN_PASSWORD) {
      return phone.req('/admin/login', { form: { password } });
    },
    async addBill(reg) {
      const fd = new FormData();
      fd.append('reg', reg);
      fd.append('photos', new Blob([JPEG], { type: 'image/jpeg' }), 'p.jpg');
      const res = await phone.req('/bills', { method: 'POST', body: fd });
      return Number(res.headers.get('location').match(/\/bills\/(\d+)/)[1]);
    },
    signedIn: async () => (await phone.req('/')).status === 200,
    hasCar: async (reg) => (await phone.req(`/cars/${reg}`)).status === 200,
  };
  return phone;
}

async function adminPhone(server) {
  const p = server.phone();
  await p.login();
  assert.equal((await p.admin()).status, 303);
  return p;
}

test('Admin is off until ADMIN_PASSWORD is set', async (t) => {
  const { phone } = await startServer(t, { ADMIN_PASSWORD: '' });
  const p = phone();
  await p.login();
  assert.match(await p.page('/admin'), /Admin is switched off/);
  assert.equal((await p.admin('anything')).status, 404);
  assert.equal((await p.req('/admin/backups')).headers.get('location'), '/admin');
});

test('the admin password must be long and different from the workshop password', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-admin-cfg-'));
  try {
    assert.throws(() => loadConfig({ DATA_DIR: dir, APP_PASSWORD: PASSWORD, ADMIN_PASSWORD: 'short' }), /at least 12/);
    assert.throws(() => loadConfig({ DATA_DIR: dir, APP_PASSWORD: 'same-password-1', ADMIN_PASSWORD: 'same-password-1' }), /different/);
    assert.equal(loadConfig({ DATA_DIR: dir, APP_PASSWORD: PASSWORD }).adminPassword, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Admin needs sign-in and the admin password; every admin page is closed without them', async (t) => {
  const server = await startServer(t);
  const outsider = server.phone();
  assert.equal((await outsider.req('/admin')).headers.get('location'), '/login');

  const p = server.phone();
  await p.login();
  assert.match(await p.page('/admin'), /Enter the admin password/);
  const pages = ['/admin/backups', '/admin/reports', '/admin/reports/cars', '/admin/reports/cars.csv', '/admin/devices',
    '/admin/passkeys', '/admin/deleted', '/admin/deleted/1', '/admin/photos/1', '/admin/backups/x.db/download'];
  for (const url of pages) assert.equal((await p.req(url)).headers.get('location'), '/admin', url);
  const posts = ['/admin/backups', '/admin/backups/x.db/restore', '/admin/devices/1/rename', '/admin/devices/1/signout',
    '/admin/passkeys/1/remove', '/admin/deleted/1/undelete'];
  for (const url of posts) assert.equal((await p.req(url, { form: {} })).status, 403, url);

  const wrong = await p.admin('nope');
  assert.equal(wrong.status, 401);
  assert.match(await wrong.text(), /Wrong admin password/);
  assert.ok(!p.jar.has('sm_admin'));
  // A made-up or tampered admin cookie does not work.
  p.jar.set('sm_admin', `${Buffer.from(JSON.stringify({ exp: Date.now() + 1e6 })).toString('base64url')}.abc`);
  assert.equal((await p.req('/admin/backups')).headers.get('location'), '/admin');
  p.jar.set('sm_admin', `payload.${encodeURIComponent('é'.repeat(43))}`);
  assert.equal((await p.req('/admin/reports')).headers.get('location'), '/admin', 'malformed Unicode signatures are rejected, not thrown');
});

test('the admin session is its own short-lived cookie, ended by Leave admin or signing out', async (t) => {
  const server = await startServer(t);
  const p = server.phone();
  await p.login();
  const res = await p.admin();
  assert.equal(res.headers.get('location'), '/admin');
  const set = res.headers.getSetCookie().find((c) => c.startsWith('sm_admin='));
  assert.match(set, /; Path=\/admin; HttpOnly; SameSite=Strict; Max-Age=3600$/);
  assert.match(await p.page('/admin'), /<h1>System<\/h1>/);

  assert.equal((await p.req('/admin/logout', { form: {} })).headers.get('location'), '/backup');
  assert.ok(!p.jar.has('sm_admin'));
  assert.match(await p.page('/admin'), /Enter the admin password/);

  await p.admin();
  await p.req('/logout', { form: {} });
  assert.ok(!p.jar.has('sm_admin'), 'signing out also leaves admin');

});

test('Admin expires at exactly one hour, gating GET and form/JSON POST without ending workshop sign-in', async (t) => {
  const server = await startServer(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const p = await adminPhone(server);
  const id = server.app.repo.listDevices()[0].id;
  t.mock.timers.tick(3600000 - 1);
  assert.equal((await p.req('/admin/reports')).status, 200);
  assert.equal((await p.req(`/admin/devices/${id}/rename`, { form: { label: 'Before expiry' } })).status, 303);
  t.mock.timers.tick(1);
  assert.equal((await p.req('/admin/reports')).headers.get('location'), '/admin');
  assert.equal((await p.req(`/admin/devices/${id}/rename`, { form: { label: 'Forbidden' } })).status, 403);
  for (const url of ['/admin/passkeys/options', '/admin/passkeys']) {
    const res = await p.req(url, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'admin_required' });
  }
  assert.equal(server.app.repo.getDevice(id).label, 'Before expiry');
  assert.ok(await p.signedIn());
  assert.equal((await p.admin()).status, 303);
  assert.equal((await p.req('/admin/reports')).status, 200);
});

test('rotating only the admin password invalidates a real grant for GET and POST', async (t) => {
  const env = { SESSION_SECRET: 'same-session-secret-for-rotation' };
  const before = await startServer(t, env);
  const p = await adminPhone(before);
  const token = p.jar.get('sm_admin');
  const after = await startServer(t, { ...env, ADMIN_PASSWORD: 'new-admin-password-123' });
  const q = after.phone();
  q.jar.set('sm_session', p.jar.get('sm_session'));
  q.jar.set('sm_admin', token);
  assert.ok(await q.signedIn(), 'workshop password and secret did not change');
  assert.equal((await q.req('/admin/reports')).headers.get('location'), '/admin');
  assert.equal((await q.req('/admin/devices/1/rename', { form: { label: 'Forbidden' } })).status, 403);
  assert.equal((await q.admin('new-admin-password-123')).status, 303);
  assert.equal((await q.req('/admin/reports')).status, 200);
});

test('remote device signout cannot resurrect Admin through workshop-only re-login', async (t) => {
  const server = await startServer(t);
  const lost = await adminPhone(server);
  const office = await adminPhone(server);
  const id = JSON.parse(Buffer.from(lost.jar.get('sm_session').split('.')[0], 'base64url')).d;
  await new Promise((r) => setTimeout(r, 5));
  await office.req(`/admin/devices/${id}/signout`, { form: {} });
  assert.ok(!(await lost.signedIn()));
  await new Promise((r) => setTimeout(r, 5));
  await lost.login();
  assert.ok(await lost.signedIn());
  assert.equal((await lost.req('/admin/reports')).headers.get('location'), '/admin');
  assert.equal((await lost.req(`/admin/devices/${id}/rename`, { form: { label: 'Forbidden' } })).status, 403);
  assert.equal((await lost.admin()).status, 303);
});

test('passkey registration preserves the original Admin deadline, and removal cannot resurrect its grant', async (t) => {
  const server = await startServer(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  for (const remote of [false, true]) {
    const p = await adminPhone(server);
    const exp = JSON.parse(Buffer.from(p.jar.get('sm_admin').split('.')[0], 'base64url')).exp;
    t.mock.timers.tick(1000);
    const options = await p.req('/admin/passkeys/options', {
      method: 'POST', body: '{}', headers: { 'content-type': 'application/json' },
    });
    const response = createAuthenticator().register(await options.json(), server.base);
    const registered = await p.req('/admin/passkeys', {
      method: 'POST', body: JSON.stringify(response), headers: { 'content-type': 'application/json' },
    });
    assert.equal(registered.status, 200);
    let token = p.jar.get('sm_admin');
    assert.equal(JSON.parse(Buffer.from(token.split('.')[0], 'base64url')).exp, exp);
    assert.equal((await p.req('/admin/reports')).status, 200, 'registration retains Admin');
    if (!remote) {
      t.mock.timers.tick(exp - Date.now());
      assert.equal((await p.req('/admin/reports')).headers.get('location'), '/admin', 'registration did not extend the deadline');
      assert.equal((await p.req('/admin/passkeys/options', { form: {} })).status, 403);
      await p.admin();
      token = p.jar.get('sm_admin');
    }
    const id = JSON.parse(Buffer.from(p.jar.get('sm_session').split('.')[0], 'base64url')).pk;
    const remover = remote ? await adminPhone(server) : p;
    await remover.req(`/admin/passkeys/${id}/remove`, { form: {} });
    if (!remote) assert.ok(!p.jar.has('sm_admin'), 'own removal clears Admin too');
    assert.ok(!(await p.signedIn()));
    t.mock.timers.tick(1);
    await p.login();
    p.jar.set('sm_admin', token);
    assert.equal((await p.req('/admin/reports')).headers.get('location'), '/admin');
    assert.equal((await p.req('/admin/passkeys/options', { form: {} })).status, 403);
  }
});

test('wrong admin passwords count towards the sign-in lockout', async (t) => {
  const server = await startServer(t);
  const p = server.phone();
  await p.login();
  for (let i = 0; i < 10; i++) assert.equal((await p.admin('nope')).status, 401);
  const locked = await p.admin();
  assert.equal(locked.status, 429);
  assert.match(await locked.text(), /Too many wrong passwords/);
});

test('the backup page links to Admin, and the system page shows the app, data and disks', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  assert.match(await p.page('/backup'), /<a class="btn secondary" href="\/admin">Open admin<\/a>/);
  await p.addBill('MH12AB1234');
  await p.addBill('MH12AB1234');
  const page = await p.page('/admin');
  assert.match(page, /<dt>Bills<\/dt><dd>2 \(\+ 0 deleted\)<\/dd>/);
  assert.match(page, /<dt>Cars<\/dt><dd>1<\/dd>/);
  assert.match(page, /<dt>Database schema<\/dt><dd>\d+<\/dd>/);
  assert.match(page, /<dt>Last backup<\/dt><dd>None yet<\/dd>/);
  assert.match(page, /<td>Photos<\/td><td>[\d.]+ [KMG]B<\/td><td>[\d.]+ [KMG]B<\/td>/);
});

test('backups: make one, check it, download it; unknown names are not found', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  await p.addBill('MH12AB1234');
  assert.equal((await p.req('/admin/backups', { form: {} })).headers.get('location'), '/admin/backups?done=backup_done');
  const page = await p.page('/admin/backups?done=backup_done');
  assert.match(page, /Backup done\./);
  const name = page.match(/action="\/admin\/backups\/(shree-motors-[\w-]+\.db)\/verify"/)[1];

  const verified = await (await p.req(`/admin/backups/${name}/verify`, { form: {} })).text();
  assert.match(verified, /is complete: it opens fine and all its photos are in the backup folder/);
  assert.match(verified, /1 bills in this backup/);

  // A photo missing from the backup folder is reported.
  const mirror = path.join(server.config.backupDir, 'photos');
  const [month] = fs.readdirSync(mirror, { recursive: true }).filter((f) => f.endsWith('.jpg') && !f.includes('thumb'));
  fs.rmSync(path.join(mirror, month));
  assert.match(await (await p.req(`/admin/backups/${name}/verify`, { form: {} })).text(), /1 photo files are missing/);

  const dl = await p.req(`/admin/backups/${name}/download`);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get('content-disposition'), `attachment; filename=${name}`);
  const bytes = Buffer.from(await dl.arrayBuffer());
  assert.equal(bytes.subarray(0, 15).toString(), 'SQLite format 3');

  for (const bad of ['nope.db', '..%2F..%2Fshree-motors.db', '%2e%2e']) {
    assert.equal((await p.req(`/admin/backups/${bad}/download`)).status, 404, bad);
    assert.equal((await p.req(`/admin/backups/${bad}/restore`)).status, 404, bad);
  }

  // A photo lost from the photos folder (and so from the backup too) still gives a backup, with a warning.
  fs.rmSync(path.join(server.config.photosDir, month));
  await new Promise((r) => setTimeout(r, 1000)); // backups are named to the second
  const incomplete = await p.req('/admin/backups', { form: {} });
  assert.equal(incomplete.headers.get('location'), '/admin/backups?done=backup_incomplete');
  assert.match(await p.page('/admin/backups?done=backup_incomplete'), /some photo files are missing/);
});

test('restore from the browser: asks to type RESTORE, replaces the data, keeps the old copy, app keeps working', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  await p.addBill('MH12AB1234');
  await p.req('/admin/backups', { form: {} });
  const name = (await p.page('/admin/backups')).match(/\/admin\/backups\/(shree-motors-[\w-]+\.db)\/restore/)[1];
  await p.addBill('KA01XY9999'); // added after the backup: the restore removes it

  assert.match(await p.page(`/admin/backups/${name}/restore`), /Type RESTORE to confirm/);
  const refused = await p.req(`/admin/backups/${name}/restore`, { form: { confirm: 'yes' } });
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /Type RESTORE to confirm\./);
  assert.ok(await p.hasCar('KA01XY9999'));

  await new Promise((r) => setTimeout(r, 1100)); // backup names are per second
  const res = await p.req(`/admin/backups/${name}/restore`, { form: { confirm: ' restore ' } });
  assert.equal(res.headers.get('location'), '/admin/backups?done=restored');
  assert.ok(!(await p.hasCar('KA01XY9999')));
  assert.ok(await p.hasCar('MH12AB1234'));
  const kinds = (await p.page('/admin/backups')).match(/<span class="badge">(before-restore|manual)<\/span>/g);
  assert.deepEqual(kinds.sort(), ['<span class="badge">before-restore</span>', '<span class="badge">manual</span>']);

  // The app works on the restored database: new bills save and show up.
  const id = await p.addBill('GJ05QW0001');
  assert.match(await p.page(`/bills/${id}`), /GJ 05 QW 0001/);
});

test('a backup from a newer app version is not restored, and nothing changes', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  await p.addBill('MH12AB1234');
  await p.req('/admin/backups', { form: {} });
  const name = (await p.page('/admin/backups')).match(/\/admin\/backups\/(shree-motors-[\w-]+\.db)\/restore/)[1];
  const file = path.join(server.config.backupDir, 'snapshots', name);
  const snap = new DatabaseSync(file);
  snap.exec('PRAGMA user_version = 999');
  snap.close();

  const res = await p.req(`/admin/backups/${name}/restore`, { form: { confirm: 'RESTORE' } });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Restore failed, nothing was changed: that backup is from a newer version of the app/);
  assert.ok(await p.hasCar('MH12AB1234'));
  assert.equal((await p.page('/admin/backups')).match(/before-restore/), null);
});

test('restore validates migration and links before replacing the open database', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  await p.addBill('MH12AB1234');
  await p.req('/admin/backups', { form: {} });
  const name = (await p.page('/admin/backups')).match(/\/admin\/backups\/(shree-motors-[\w-]+\.db)\/restore/)[1];
  await p.addBill('KA01XY9999');
  const original = server.app.db;
  const snap = new DatabaseSync(path.join(server.config.backupDir, 'snapshots', name));
  snap.exec(`PRAGMA foreign_keys = OFF;
    ALTER TABLE devices DROP COLUMN signed_out_at; PRAGMA user_version = 5;
    INSERT INTO photos (bill_id, position, file_path, mime_type, size_bytes)
      VALUES (999, 1, 'orphan.jpg', 'image/jpeg', 1)`);
  snap.close();

  const res = await p.req(`/admin/backups/${name}/restore`, { form: { confirm: 'RESTORE' } });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /broken links/);
  assert.equal(server.app.db, original);
  assert.ok(await p.hasCar('KA01XY9999'));
  assert.ok(await p.hasCar('MH12AB1234'));
  assert.ok(await p.addBill('GJ05QW0001'));
  assert.ok(!fs.existsSync(`${server.config.dbFile}.restoring`));
  assert.ok(!(await p.page('/admin/backups')).includes('before-restore'));
});

test('restore recovers from staging copy, replacement rename and final open failures', async (t) => {
  for (const failure of ['copy', 'rename', 'open']) {
    await t.test(failure, async (t) => {
      const server = await startServer(t);
      const p = await adminPhone(server);
      await p.addBill('MH12AB1234');
      await p.req('/admin/backups', { form: {} });
      const name = (await p.page('/admin/backups')).match(/\/admin\/backups\/(shree-motors-[\w-]+\.db)\/restore/)[1];
      await p.addBill('KA01XY9999');
      const original = server.app.db;
      let replaced = false;
      let failed = false;
      const copy = fs.copyFileSync;
      const rename = fs.renameSync;
      const exec = DatabaseSync.prototype.exec;
      t.mock.method(fs, 'copyFileSync', function (from, to, ...args) {
        if (failure === 'copy' && to === `${server.config.dbFile}.restoring`) {
          fs.writeFileSync(to, 'interrupted copy');
          throw new Error('simulated staging copy failure');
        }
        return copy.call(this, from, to, ...args);
      });
      t.mock.method(fs, 'renameSync', function (from, to) {
        if (from === `${server.config.dbFile}.restoring` && to === server.config.dbFile) {
          if (failure === 'rename') throw new Error('simulated replacement rename failure');
          replaced = true;
        }
        return rename.call(this, from, to);
      });
      t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
        if (failure === 'open' && replaced && !failed && sql.includes('PRAGMA journal_mode = WAL')) {
          failed = true;
          throw new Error('simulated final open failure');
        }
        return exec.call(this, sql);
      });
      const res = await p.req(`/admin/backups/${name}/restore`, { form: { confirm: 'RESTORE' } });
      assert.equal(res.status, 400);
      assert.match(await res.text(), /simulated .* failure/);
      if (failure === 'copy') assert.equal(server.app.db, original);
      if (failure === 'open') assert.ok(failed, 'fault occurs after replacement');
      assert.ok(await p.hasCar('KA01XY9999'), 'original post-backup data survives');
      assert.ok(await p.hasCar('MH12AB1234'));
      assert.ok(await p.addBill('GJ05QW0001'), 'repository remains writable');
      for (const suffix of ['.restoring', '.restoring-wal', '.restoring-shm', '.rollback']) {
        assert.ok(!fs.existsSync(server.config.dbFile + suffix), suffix);
      }
    });
  }
});

test('restore migrates a valid older candidate before installing it', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  await p.addBill('MH12AB1234');
  await p.req('/admin/backups', { form: {} });
  const name = (await p.page('/admin/backups')).match(/\/admin\/backups\/(shree-motors-[\w-]+\.db)\/restore/)[1];
  const snap = new DatabaseSync(path.join(server.config.backupDir, 'snapshots', name));
  snap.exec('ALTER TABLE devices DROP COLUMN signed_out_at; PRAGMA user_version = 5');
  snap.close();
  const res = await p.req(`/admin/backups/${name}/restore`, { form: { confirm: 'RESTORE' } });
  assert.equal(res.headers.get('location'), '/admin/backups?done=restored');
  assert.equal(server.app.db.prepare('PRAGMA user_version').get().user_version, 6);
  assert.ok(await p.hasCar('MH12AB1234'));
  assert.ok(await p.addBill('GJ05QW0001'));
});

test('restore refuses missing photos and thumbnails without changing the live database', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  await p.addBill('MH12AB1234');
  const originalPhoto = server.app.db.prepare('SELECT file_path FROM photos').get().file_path;
  const thumbnail = `${originalPhoto}-thumb.jpg`;
  fs.writeFileSync(path.join(server.config.photosDir, thumbnail), 'thumbnail');
  server.app.db.prepare('UPDATE photos SET thumb_path = ?').run(thumbnail);
  await p.req('/admin/backups', { form: {} });
  const name = (await p.page('/admin/backups')).match(/\/admin\/backups\/(shree-motors-[\w-]+\.db)\/restore/)[1];
  await p.addBill('KA01XY9999');
  const original = server.app.db;
  for (const file of [originalPhoto, thumbnail]) {
    fs.rmSync(path.join(server.config.photosDir, file));
    fs.rmSync(path.join(server.config.backupDir, 'photos', file));
  }
  const res = await p.req(`/admin/backups/${name}/restore`, { form: { confirm: 'RESTORE' } });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /incomplete: 2 missing photo files/);
  assert.equal(server.app.db, original);
  assert.ok(await p.hasCar('KA01XY9999'));
  assert.ok(await p.addBill('GJ05QW0001'));
  assert.ok(!fs.existsSync(`${server.config.dbFile}.restoring`));
});

test('an upload spanning restore is cancelled with a retry message', async (t) => {
  const server = await startServer(t);
  const admin = await adminPhone(server);
  await admin.addBill('MH12AB1234');
  await admin.req('/admin/backups', { form: {} });
  const name = (await admin.page('/admin/backups')).match(/\/admin\/backups\/(shree-motors-[\w-]+\.db)\/restore/)[1];
  const uploader = server.phone('Other phone');
  await uploader.login();
  const before = fs.readdirSync(server.config.photosDir, { recursive: true }).filter((f) => f.endsWith('.jpg')).length;
  const boundary = 'restore-regression';
  const prefix = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="reg"\r\n\r\nKA01XY9999\r\n--${boundary}\r\nContent-Disposition: form-data; name="photos"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), JPEG]);
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`);
  let upload;
  const response = new Promise((resolve, reject) => {
    upload = request(`${server.base}/bills`, { method: 'POST', headers: {
      cookie: [...uploader.jar].map(([k, v]) => `${k}=${v}`).join('; '),
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'content-length': prefix.length + suffix.length,
    } }, (res) => { res.resume(); resolve(res); });
    upload.on('error', reject);
    upload.write(prefix);
  });
  t.after(() => upload.destroy());
  for (let i = 0; i < 100; i++) {
    if (fs.readdirSync(server.config.photosDir, { recursive: true }).filter((f) => f.endsWith('.jpg')).length > before) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(fs.readdirSync(server.config.photosDir, { recursive: true }).filter((f) => f.endsWith('.jpg')).length, before + 1);
  const restored = await admin.req(`/admin/backups/${name}/restore`, { form: { confirm: 'RESTORE' } });
  assert.equal(restored.headers.get('location'), '/admin/backups?done=restored');
  upload.end(suffix);
  const res = await response;
  assert.equal(res.statusCode, 303);
  assert.match(res.headers.location, /error=restored/);
  assert.match(await uploader.page(res.headers.location), /A backup was restored while uploading/);
  assert.ok(!(await admin.hasCar('KA01XY9999')));
  assert.ok(await uploader.addBill('KA01XY9999'), 'retry identifies a device in the restored database');
});

test('reports show as tables and download as CSV for Excel', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  const office = server.phone('Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36');
  await office.login();
  await p.addBill('MH12AB1234');
  await p.addBill('MH12AB1234');
  await office.addBill('KA01XY9999');

  assert.match(await p.page('/admin/reports'), /href="\/admin\/reports\/bill-list"/);

  const cars = await p.page('/admin/reports/cars');
  assert.match(cars, /<td>MH 12 AB 1234<\/td><td>2<\/td>/);
  assert.match(cars, /<td>KA 01 XY 9999<\/td><td>1<\/td>/);

  const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7);
  assert.match(await p.page('/admin/reports/bills-per-month'), new RegExp(`<td>${month}</td><td>3</td><td>2</td><td>3</td>`));

  const perDevice = await p.page('/admin/reports/per-device');
  assert.match(perDevice, /<td>iPhone · Safari<\/td><td>2<\/td>/);
  assert.match(perDevice, /<td>Windows · Chrome<\/td><td>1<\/td>/);

  const csv = await p.req('/admin/reports/cars.csv');
  assert.match(csv.headers.get('content-type'), /^text\/csv; charset=utf-8/);
  assert.match(csv.headers.get('content-disposition'), /^attachment; filename="shree-motors-cars-\d{4}-\d{2}-\d{2}\.csv"$/);
  const text = await csv.text();
  assert.equal(text.split('\r\n')[0], 'Car number,Visits,First visit,Last visit');
  assert.equal(text.split('\r\n').length, 4);

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const list = await (await p.req(`/admin/reports/bill-list.csv?from=${today}&to=${today}`)).text();
  const rows = list.trim().split('\r\n');
  assert.equal(rows.length, 4);
  assert.match(rows[1], new RegExp(`^\\d+,MH 12 AB 1234,${today},,${today},1,iPhone · Safari,http://127\\.0\\.0\\.1:\\d+/bills/\\d+$`));
  const none = await (await p.req('/admin/reports/bill-list.csv?from=2001-01-01&to=2001-01-31')).text();
  assert.equal(none.trim().split('\r\n').length, 1, 'header only');
  assert.match(await p.page('/admin/reports/bill-list'), new RegExp(`value="${today.slice(0, 8)}01"`), 'defaults to this month');

  assert.equal((await p.req('/admin/reports/nope')).status, 404);
  assert.equal((await p.req('/admin/reports/nope.csv')).status, 404);
});

test('CSV cells that look like formulas are made harmless; report dates are checked', () => {
  const csv = toCsv([['a', 'A'], ['b', 'B']], [{ a: '=HYPERLINK("x")', b: '+1' }, { a: '@SUM(A1)', b: 'plain, "quoted"' }]);
  assert.ok(csv.startsWith('\uFEFFA,B\r\n'));
  assert.equal(csv, '\uFEFFA,B\r\n"\'=HYPERLINK(""x"")",\'+1\r\n\'@SUM(A1),"plain, ""quoted"""\r\n');
  assert.equal(toCsv([['value', 'Value']], [
    { value: null }, { value: 'first\r\nsecond' }, { value: '-1' }, { value: '\t=1' }, { value: '\r=1' },
  ]), '\uFEFFValue\r\n\r\n"first\r\nsecond"\r\n\'-1\r\n\'\t=1\r\n"\'\r=1"\r\n');

  const report = findReport('bill-list');
  const ctx = { timeZone: 'Asia/Kolkata' };
  assert.deepEqual(reportParams(report, { from: '2026-02-10', to: '2026-01-01' }, ctx), { from: '2026-01-01', to: '2026-02-10' });
  const fallback = reportParams(report, { from: "2026-01-01' OR 1=1", to: 'x' }, ctx);
  assert.match(fallback.from, /^\d{4}-\d{2}-01$/);
  assert.deepEqual(reportParams(report, { from: '2026-02-31', to: '2026-02-30' }, ctx), report.defaults(ctx));
});

test('report preview caps at 500 but its filtered CSV includes every active row and quoted phone names', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  const device = server.app.repo.listDevices()[0].id;
  server.app.repo.renameDevice(device, 'Office, "A"');
  for (let i = 0; i < 501; i++) {
    server.app.repo.createBill('MH12AB1234', i === 500 ? '2026-01-31' : '2026-01-01', '2026-02-01', [], { deviceId: device });
  }
  const deleted = server.app.repo.createBill('MH12AB1234', '2026-01-15', '2026-02-01', []);
  server.app.repo.deleteBill(deleted);
  server.app.repo.createBill('MH12AB1234', '2025-12-31', '2026-02-01', []);
  server.app.repo.createBill('MH12AB1234', '2026-02-01', '2026-02-01', []);
  const query = '?from=2026-01-01&to=2026-01-31';
  const page = await p.page(`/admin/reports/bill-list${query}`);
  assert.match(page, /501 rows; showing the first 500/);
  assert.equal((page.match(/<tbody>[\s\S]*?<\/tbody>/)[0].match(/<tr>/g) ?? []).length, 500);
  assert.match(page, /bill-list\.csv\?from=2026-01-01&amp;to=2026-01-31/);
  const csv = await p.req(`/admin/reports/bill-list.csv${query}`);
  const bytes = Buffer.from(await csv.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const lines = bytes.toString('utf8').split('\r\n');
  assert.equal(lines.length, 503, 'header, all 501 rows, trailing CRLF');
  assert.match(lines[501], /^501,MH 12 AB 1234,2026-01-31,/);
  assert.match(lines[1], /"Office, ""A"""/);
  assert.ok(!lines.some((line) => line.startsWith(`${deleted},`)));
});

test('phones: listed with what they did, renamed safely, and signed out remotely', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  const lost = server.phone('Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36');
  await lost.login();
  await lost.addBill('MH12AB1234');

  let page = await p.page('/admin/devices');
  assert.match(page, /<strong>iPhone · Safari<\/strong> <span class="badge">This phone<\/span>/);
  assert.match(page, /<strong>Android · Chrome<\/strong>/);
  assert.match(page, /1 bills added · 0 passkeys/);
  const lostId = page.match(/action="\/admin\/devices\/(\d+)\/rename"[\s\S]*?value="Android · Chrome"/)[1];

  await p.req(`/admin/devices/${lostId}/rename`, { form: { label: ' <b>Ramu\u0000</b>  phone ' } });
  page = await p.page('/admin/devices?done=renamed');
  assert.match(page, /Name saved\./);
  assert.match(page, /&lt;b&gt;Ramu&lt;\/b&gt; phone/);
  await p.req(`/admin/devices/${lostId}/rename`, { form: { label: '   ' } });
  assert.match(await p.page('/admin/devices'), /&lt;b&gt;Ramu&lt;\/b&gt; phone/, 'an empty name is ignored');

  assert.match(await p.page(`/admin/devices/${lostId}/signout`), /It will have to sign in again/);
  const res = await p.req(`/admin/devices/${lostId}/signout`, { form: {} });
  assert.equal(res.headers.get('location'), '/admin/devices?done=signed_out');
  assert.ok(!(await lost.signedIn()), 'the lost phone is signed out');
  assert.ok(await p.signedIn(), 'others stay signed in');
  assert.match(await p.page('/admin/devices'), /Signed out \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);

  // Signing in again afterwards works (only sessions from before the sign-out are ended).
  await new Promise((r) => setTimeout(r, 5));
  await lost.login();
  assert.ok(await lost.signedIn());

  assert.equal((await p.req('/admin/devices/999/signout')).status, 404);
  assert.equal((await p.req('/admin/devices/abc/rename', { form: { label: 'x' } })).status, 404);
});

test('signing out a phone can also remove its passkeys; signing out this phone ends this session', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  const other = server.phone('Mozilla/5.0 (Linux; Android 14) Chrome/131.0');
  await other.login();
  await other.page('/'); // registers the device
  const otherId = server.app.db.prepare("SELECT id FROM devices WHERE label = 'Android · Chrome'").get().id;
  server.app.repo.addPasskey({ credentialId: 'c1', publicKey: Buffer.from([1]), counter: 0, transports: [], label: 'A', deviceId: otherId });
  server.app.repo.addPasskey({ credentialId: 'c2', publicKey: Buffer.from([1]), counter: 0, transports: [], label: 'B', deviceId: otherId });

  await p.req(`/admin/devices/${otherId}/signout`, { form: { remove_passkeys: '1' } });
  assert.equal(server.app.repo.listPasskeys().length, 0);

  const myId = server.app.db.prepare("SELECT id FROM devices WHERE label = 'iPhone · Safari'").get().id;
  assert.match(await p.page(`/admin/devices/${myId}/signout`), /This is the phone you are using/);
  const res = await p.req(`/admin/devices/${myId}/signout`, { form: {} });
  assert.equal(res.headers.get('location'), '/login?msg=signed_out');
  assert.ok(!p.jar.has('sm_session'));
  assert.ok(!p.jar.has('sm_admin'));
});

test('deleted bills: listed, viewable with photos in Admin only, and can be brought back', async (t) => {
  const server = await startServer(t);
  const p = await adminPhone(server);
  const id = await p.addBill('MH12AB1234');
  const photoId = (await p.page(`/bills/${id}`)).match(/src="\/photos\/(\d+)"/)[1];
  await p.req(`/bills/${id}/delete`, { form: {} });
  assert.equal((await p.req(`/photos/${photoId}`)).status, 404);

  const list = await p.page('/admin/deleted');
  assert.match(list, new RegExp(`href="/admin/deleted/${id}"`));
  assert.match(list, /Deleted \d{4}-\d{2}-\d{2} \d{2}:\d{2} by iPhone · Safari/);
  assert.match(await p.page(`/admin/deleted/${id}`), new RegExp(`src="/admin/photos/${photoId}"`));
  const photo = await p.req(`/admin/photos/${photoId}`);
  assert.equal(photo.status, 200);
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), JPEG);
  assert.equal((await p.req(`/admin/photos/${photoId}/thumb`)).status, 200);

  const res = await p.req(`/admin/deleted/${id}/undelete`, { form: {} });
  assert.equal(res.headers.get('location'), '/admin/deleted?done=undeleted');
  assert.match(await p.page('/admin/deleted?done=undeleted'), /Bill brought back\.[\s\S]*No deleted bills\./);
  assert.equal((await p.req(`/bills/${id}`)).status, 200);
  assert.equal((await p.req(`/admin/deleted/${id}`)).status, 404, 'no longer deleted');
  assert.equal((await p.req(`/admin/deleted/${id}/undelete`, { form: {} })).status, 404);
  assert.equal((await p.req('/admin/photos/999')).status, 404);
});
