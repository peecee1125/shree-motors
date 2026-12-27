import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { toCsv, reportParams, findReport } from '../src/reports.js';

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

  // An admin cookie from before the admin password changed no longer works.
  const other = await startServer(t);
  const q = other.phone();
  await q.login();
  q.jar.set('sm_admin', p.jar.get('sm_admin') ?? 'x.y');
  assert.equal((await q.req('/admin/backups')).headers.get('location'), '/admin');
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

  const report = findReport('bill-list');
  const ctx = { timeZone: 'Asia/Kolkata' };
  assert.deepEqual(reportParams(report, { from: '2026-02-10', to: '2026-01-01' }, ctx), { from: '2026-01-01', to: '2026-02-10' });
  const fallback = reportParams(report, { from: "2026-01-01' OR 1=1", to: 'x' }, ctx);
  assert.match(fallback.from, /^\d{4}-\d{2}-01$/);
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
