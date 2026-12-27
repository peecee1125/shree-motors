import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { isValidReg } from '../src/reg.js';

const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
let dir, config, app, server, base, cookie;

const req = (p, opts = {}) =>
  fetch(base + p, { redirect: 'manual', ...opts, headers: { cookie: cookie ?? '', ...opts.headers } });

const THUMB = Buffer.concat([JPEG, Buffer.from('thumb')]);

async function addBill(reg, { photos = 1, billDate = '', thumbs = [], extra } = {}) {
  const fd = new FormData();
  fd.append('reg', reg);
  fd.append('bill_date', billDate);
  for (let i = 0; i < photos; i++) fd.append('photos', new Blob([JPEG], { type: 'image/jpeg' }), `p${i}.jpg`);
  for (const name of thumbs) fd.append('thumbs', new Blob([THUMB], { type: 'image/jpeg' }), name);
  extra?.(fd);
  return req('/bills', { method: 'POST', body: fd });
}
const billId = (res) => res.headers.get('location').match(/\/bills\/(\d+)/)[1];
const photoIds = async (id) => [...(await (await req(`/bills/${id}`)).text()).matchAll(/src="\/photos\/(\d+)"/g)].map((m) => m[1]);

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-test-'));
  config = loadConfig({ DATA_DIR: dir, APP_PASSWORD: 'correct-horse' });
  app = createApp(config);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pages and photos require sign-in; wrong password is rejected', async () => {
  assert.equal((await req('/')).headers.get('location'), '/login');
  assert.equal((await addBill('MH12AB1234')).status, 401);
  const bad = await req('/login', { method: 'POST', body: new URLSearchParams({ password: 'nope' }) });
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get('set-cookie'), null);
});

test('pages link versioned CSS so phones pick up app updates', async () => {
  const html = await (await req('/login')).text();
  assert.match(html, /href="\/static\/styles\.css\?v=[0-9a-z]+"/);
});

test('sign in, add a multi-page bill, and view it', async () => {
  const res = await req('/login', { method: 'POST', body: new URLSearchParams({ password: 'correct-horse' }) });
  assert.equal(res.status, 303);
  // Signing in sets this phone's device cookie and the session cookie; keep both, like a browser.
  cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  assert.match(cookie, /sm_dev=.*sm_session=/);

  const added = await addBill('mh-12 ab 1234', { photos: 2 });
  assert.equal(added.status, 303);
  const loc = added.headers.get('location');
  assert.match(loc, /^\/bills\/\d+\?msg=saved$/);

  const page = await (await req(loc)).text();
  assert.match(page, /MH 12 AB 1234/);
  assert.match(page, /Page 2/);
  const photoId = page.match(/\/photos\/(\d+)/)[1];
  const photo = await req(`/photos/${photoId}`);
  assert.equal(photo.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), JPEG);
});

test('rejects missing photo, bad number, and future date', async () => {
  assert.match((await addBill('MH12AB1234', { photos: 0 })).headers.get('location'), /error=photo&/);
  assert.match((await addBill('12')).headers.get('location'), /error=reg&/);
  assert.match((await addBill('MH12AB1234', { billDate: '2999-01-01' })).headers.get('location'), /error=date&/);
  assert.match((await addBill('MH12AB1234', { billDate: '2025-02-31' })).headers.get('location'), /error=date&/);
  assert.equal((await req('/api/same-day?reg=MH12AB1234&date=2025-02-31')).status, 400);
});

test('search by full number or last 4 characters', async () => {
  await addBill('KA01XY1234', { billDate: '2024-03-15' });
  await addBill('DL3CAB9876');

  const full = await req('/search?q=dl 3c ab 9876');
  assert.equal(full.headers.get('location'), '/cars/DL3CAB9876');

  const last4 = await (await req('/search?q=1234')).text();
  assert.match(last4, /MH 12 AB 1234/);
  assert.match(last4, /KA 01 XY 1234/);

  // Partial numbers and look-alike characters still find the car.
  assert.equal((await req('/search?q=MH12AB')).headers.get('location'), '/cars/MH12AB1234');
  assert.equal((await req('/search?q=DL3CA89876')).headers.get('location'), '/cars/DL3CAB9876');
  assert.match(await (await req('/search?q=0000')).text(), /No bills found/);

  const car = await (await req('/cars/KA01XY1234')).text();
  assert.match(car, /aria-label="KA 01 XY 1234, Bill date 15\/03\/2024"[^]*<strong class="reg">15\/03\/2024<\/strong>/);
});

test('correct the car number, then delete the bill', async () => {
  const loc = (await addBill('UP32ZZ0001')).headers.get('location');
  const id = loc.match(/\d+/)[0];

  const edited = await req(`/bills/${id}/edit`, { method: 'POST', body: new URLSearchParams({ reg: 'UP32ZZ0002' }) });
  assert.equal(edited.headers.get('location'), `/bills/${id}?msg=updated`);
  assert.equal((await req('/search?q=UP32ZZ0002')).headers.get('location'), '/cars/UP32ZZ0002');
  assert.match(await (await req('/search?q=UP32ZZ0001')).text(), /No bills found/);

  const page = await (await req(`/bills/${id}`)).text();
  const photoId = page.match(/\/photos\/(\d+)/)[1];
  await req(`/bills/${id}/delete`, { method: 'POST' });
  assert.equal((await req(`/bills/${id}`)).status, 404);
  assert.equal((await req(`/photos/${photoId}`)).status, 404);
  assert.match(await (await req('/search?q=UP32ZZ0002')).text(), /No bills found/);
});

test('cross-site form posts are blocked', async () => {
  const res = await req('/bills/1/delete', { method: 'POST', headers: { origin: 'https://evil.example' } });
  assert.equal(res.status, 403);
});

test('typing a full number goes straight to that car even if others also match', async () => {
  await addBill('MH12AB12345');
  assert.equal((await req('/search?q=MH12AB1234')).headers.get('location'), '/cars/MH12AB1234');
});

test('"add bill for" is offered only when the searched number is a valid car number', async () => {
  assert.match(await (await req('/search?q=GJ05ZZ7777')).text(), /href="\/add\?reg=GJ05ZZ7777"/);
  assert.doesNotMatch(await (await req('/search?q=7777')).text(), /\/add\?reg=/);
});

test('search needs at least 4 characters; empty search shows recent bills', async () => {
  assert.match(await (await req('/search?q=MH1')).text(), /at least 4/);
  assert.match(await (await req('/search')).text(), /Recently added/);
});

test('thumbnails are stored with their photo and used in lists', async () => {
  const res = await addBill('TN09TH0001', { photos: 2, thumbs: ['thumb-1.jpg', 'thumb-0.jpg', 'thumb-0.jpg', 'junk.jpg'] });
  const id = billId(res);
  const [first, second] = await photoIds(id);
  assert.deepEqual(Buffer.from(await (await req(`/photos/${first}/thumb`)).arrayBuffer()), THUMB);
  assert.deepEqual(Buffer.from(await (await req(`/photos/${second}/thumb`)).arrayBuffer()), THUMB);
  assert.match(await (await req('/cars/TN09TH0001')).text(), new RegExp(`/photos/${first}/thumb`));

  // Only the two used thumbnails are kept; the duplicate and badly named ones are removed.
  const thumbsOnDisk = fs.readdirSync(config.photosDir, { recursive: true }).filter((f) => f.endsWith('-thumb.jpg'));
  assert.equal(thumbsOnDisk.length, 2);
});

test('bills without a thumbnail fall back to the full photo', async () => {
  const id = billId(await addBill('TN09TH0002'));
  const [photo] = await photoIds(id);
  assert.deepEqual(Buffer.from(await (await req(`/photos/${photo}/thumb`)).arrayBuffer()), JPEG);
});

test('thumbnails must be JPEG', async () => {
  const res = await addBill('TN09TH0003', {
    extra: (fd) => fd.append('thumbs', new Blob(['x'], { type: 'image/png' }), 'thumb-0.jpg'),
  });
  assert.match(res.headers.get('location'), /error=photo_type/);
});

test('non-image uploads and too many photos are rejected and cleaned up', async () => {
  const before = fs.readdirSync(config.photosDir, { recursive: true }).length;
  const bad = await addBill('TN09TH0004', {
    extra: (fd) => fd.append('photos', new Blob(['<html>'], { type: 'text/html' }), 'x.html'),
  });
  assert.match(bad.headers.get('location'), /error=photo_type/);
  assert.match((await addBill('TN09TH0004', { photos: 11 })).headers.get('location'), /error=photo_count/);
  const after = fs.readdirSync(config.photosDir, { recursive: true }).filter((f) => !fs.statSync(path.join(config.photosDir, f)).isDirectory());
  assert.ok(after.length <= before);
});

test('full-screen viewer pages with previous/next links', async () => {
  const id = billId(await addBill('AP16VW0001', { photos: 3 }));
  const bill = await (await req(`/bills/${id}`)).text();
  assert.match(bill, new RegExp(`href="/bills/${id}/pages/1"`));

  const p1 = await (await req(`/bills/${id}/pages/1`)).text();
  assert.match(p1, /Page 1 of 3/);
  assert.doesNotMatch(p1, /viewer-prev/);
  assert.match(p1, new RegExp(`id="viewer-next" class="viewer-btn" href="/bills/${id}/pages/2"`));
  assert.match(p1, new RegExp(`id="viewer-close" class="viewer-btn" href="/bills/${id}"`));

  const p3 = await (await req(`/bills/${id}/pages/3`)).text();
  assert.match(p3, /viewer-prev/);
  assert.doesNotMatch(p3, /viewer-next/);

  assert.equal((await req(`/bills/${id}/pages/4`)).status, 404);
  assert.equal((await req(`/bills/${id}/pages/x`)).status, 404);
});

test('same-day check counts bills for the car on the given date (today by default)', async () => {
  await addBill('WB20DD0001');
  await addBill('WB20DD0001', { billDate: '2025-05-05' });
  const count = async (qs) => (await (await req(`/api/same-day?${qs}`)).json()).count;
  assert.equal(await count('reg=wb 20 dd 0001'), 1);
  assert.equal(await count('reg=WB20DD0001&date=2025-05-05'), 1);
  assert.equal(await count('reg=WB20DD0001&date=2025-05-06'), 0);
  assert.equal((await req('/api/same-day?reg=1')).status, 400);
});

test('upload date is the workshop’s date', async () => {
  const id = billId(await addBill('RJ14UD0001'));
  const { upload_date } = app.db.prepare('SELECT upload_date FROM bills WHERE id = ?').get(id);
  assert.equal(upload_date, new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()));
});

test('backup page lists backups and "Back up now" makes one', async () => {
  assert.match(await (await req('/backup')).text(), /No backups yet/);
  const res = await req('/backup', { method: 'POST' });
  assert.equal(res.headers.get('location'), '/backup?msg=backup_done');
  const page = await (await req(res.headers.get('location'))).text();
  assert.match(page, /Backup done/);
  assert.match(page, /Manual/);
  assert.equal(fs.readdirSync(path.join(config.backupDir, 'snapshots')).length, 1);
});

test('editing to an invalid number is refused', async () => {
  const id = billId(await addBill('HR26ED0001'));
  const res = await req(`/bills/${id}/edit`, { method: 'POST', body: new URLSearchParams({ reg: '12' }) });
  assert.equal(res.status, 400);
  assert.equal((await req('/search?q=HR26ED0001')).headers.get('location'), '/cars/HR26ED0001');
});

test('language switch is remembered and only redirects within the app', async () => {
  const res = await req('/lang/hi?next=//evil.example');
  assert.equal(res.headers.get('location'), '/');
  const lang = res.headers.get('set-cookie').split(';')[0];
  const page = await (await req('/', { headers: { cookie: `${cookie}; ${lang}` } })).text();
  assert.match(page, /बिल जोड़ें/);
});

test('unknown bills and photos are 404', async () => {
  for (const p of ['/bills/99999', '/bills/abc', '/photos/99999', '/photos/abc/thumb', '/nope']) {
    assert.equal((await req(p)).status, 404, p);
  }
});

test('security headers are set', async () => {
  const res = await req('/');
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('sign out asks first: the confirm page does not sign out', async () => {
  const page = await req('/logout');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form method="post" action="\/logout"/);
  assert.doesNotMatch(page.headers.get('set-cookie') ?? '', /sm_session/);
  assert.equal((await req('/')).status, 200);
});

test('signing out ends the session cookie', async () => {
  const res = await req('/logout', { method: 'POST' });
  assert.equal(res.headers.get('location'), '/login?msg=signed_out');
  assert.match(res.headers.get('set-cookie'), /sm_session=;.*Max-Age=0/);
});

test('Add Bill pre-fills the car number and passes strings to the page script', async () => {
  const page = await (await req('/add?reg=mh 12 ab 1234')).text();
  assert.match(page, /id="reg" name="reg" value="MH12AB1234"/);
  const strings = JSON.parse(page.match(/<script id="i18n" type="application\/json">(.*?)<\/script>/s)[1]);
  assert.equal(strings.pageN, 'Page {n}');
  assert.equal(strings.maxPhotos, 10);
  assert.ok(strings.err_reg && strings.savedOffline);
  // The phone checks car numbers with exactly the server's rule.
  const rules = strings.regRules.map((r) => new RegExp(r));
  for (const reg of ['MH12AB1234', '22BH1234AA', 'MHABCD', '12345', 'MH1']) {
    assert.equal(rules.every((r) => r.test(reg)), isValidReg(reg), reg);
  }
});

test('the same upload sent twice (a retry) is saved only once', async () => {
  const send = () => addBill('UP16CD0001', { photos: 2, extra: (fd) => fd.append('client_id', 'retry-test-0001') });
  const first = billId(await send());
  const files = () => fs.readdirSync(config.photosDir, { recursive: true }).length;
  const before = files();
  assert.equal(billId(await send()), first);
  await new Promise((r) => setTimeout(r, 100)); // leftover uploads are removed in the background
  assert.equal(files(), before, 'photos from the repeat are not kept');
  const n = app.db.prepare("SELECT COUNT(*) AS n FROM bills b JOIN cars c ON c.id = b.car_id WHERE c.reg_no = 'UP16CD0001'").get().n;
  assert.equal(n, 1);
});

test('edit page shows the current number', async () => {
  const id = billId(await addBill('HR26ED0002'));
  assert.match(await (await req(`/bills/${id}/edit`)).text(), /value="HR26ED0002"/);
});

test('iPhone HEIC photos are refused (most browsers cannot show them)', async () => {
  const res = await addBill('TN09TH0005', {
    photos: 0,
    extra: (fd) => fd.append('photos', new Blob([JPEG], { type: 'image/heic' }), 'IMG_0001.HEIC'),
  });
  assert.match(res.headers.get('location'), /error=photo_type/);
});

test('saved photos get a fingerprint, and bills record which phone added, edited and deleted them', async () => {

  const fd = new FormData();
  fd.append('reg', 'GA07FP0001');
  fd.append('photos', new Blob([JPEG], { type: 'image/jpeg' }), 'p.jpg');
  const id = billId(await req('/bills', { method: 'POST', body: fd }));
  await req(`/bills/${id}/edit`, { method: 'POST', body: new URLSearchParams({ reg: 'GA07FP0002' }) });
  await req(`/bills/${id}/delete`, { method: 'POST' });

  const devId = app.db.prepare('SELECT MAX(id) AS id FROM devices').get().id;
  const bill = app.db.prepare('SELECT created_by, updated_by, deleted_by FROM bills WHERE id = ?').get(id);
  assert.deepEqual({ ...bill }, { created_by: devId, updated_by: devId, deleted_by: devId });
  const { sha256 } = app.db.prepare('SELECT sha256 FROM photos WHERE bill_id = ?').get(id);
  assert.equal(sha256, crypto.createHash('sha256').update(JPEG).digest('hex'));
});

test('upgrading an existing database saves a backup first', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-upg-'));
  try {
    const cfg = loadConfig({ DATA_DIR: root, APP_PASSWORD: 'correct-horse' });
    fs.mkdirSync(path.dirname(cfg.dbFile), { recursive: true });
    const old = new DatabaseSync(cfg.dbFile);
    old.exec(`CREATE TABLE bills (id INTEGER PRIMARY KEY AUTOINCREMENT, reg_no TEXT NOT NULL, bill_date TEXT,
      created_at TEXT NOT NULL, updated_at TEXT, deleted_at TEXT, source TEXT NOT NULL DEFAULT 'manual');
      CREATE TABLE photos (id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id INTEGER NOT NULL, position INTEGER NOT NULL,
      file_path TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL);
      INSERT INTO bills (reg_no, created_at) VALUES ('MH12AB1234', '2026-01-01T00:00:00.000Z');`);
    old.close();
    const upgraded = createApp(cfg);
    upgraded.close();
    const [backup] = fs.readdirSync(path.join(cfg.backupDir, 'snapshots'));
    assert.match(backup, /-before-upgrade\.db$/);
    const snap = new DatabaseSync(path.join(cfg.backupDir, 'snapshots', backup), { readOnly: true });
    assert.equal(snap.prepare('SELECT reg_no FROM bills').get().reg_no, 'MH12AB1234', 'backup has the old layout');
    snap.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Runs last: it locks this address out of signing in.
test('after 10 wrong passwords, sign-in is refused for a while', async () => {
  const attempt = (password) => req('/login', { method: 'POST', body: new URLSearchParams({ password }) });
  for (let i = 0; i < 10; i++) assert.equal((await attempt('nope')).status, 401);
  const locked = await attempt('correct-horse');
  assert.equal(locked.status, 429);
  assert.match(await locked.text(), /Too many tries/);
});
