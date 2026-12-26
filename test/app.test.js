import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
let dir, app, server, base, cookie;

const req = (p, opts = {}) =>
  fetch(base + p, { redirect: 'manual', ...opts, headers: { cookie: cookie ?? '', ...opts.headers } });

async function addBill(reg, { photos = 1, billDate = '' } = {}) {
  const fd = new FormData();
  fd.append('reg', reg);
  fd.append('bill_date', billDate);
  for (let i = 0; i < photos; i++) fd.append('photos', new Blob([JPEG], { type: 'image/jpeg' }), `p${i}.jpg`);
  return req('/bills', { method: 'POST', body: fd });
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-test-'));
  app = createApp(loadConfig({ DATA_DIR: dir, APP_PASSWORD: 'correct-horse' }));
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

test('sign in, add a multi-page bill, and view it', async () => {
  const res = await req('/login', { method: 'POST', body: new URLSearchParams({ password: 'correct-horse' }) });
  assert.equal(res.status, 303);
  cookie = res.headers.get('set-cookie').split(';')[0];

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
});

test('search by full number or last 4 characters', async () => {
  await addBill('KA01XY1234', { billDate: '2024-03-15' });
  await addBill('DL3CAB9876');

  const full = await req('/search?q=dl 3c ab 9876');
  assert.equal(full.headers.get('location'), '/cars/DL3CAB9876');

  const last4 = await (await req('/search?q=1234')).text();
  assert.match(last4, /MH 12 AB 1234/);
  assert.match(last4, /KA 01 XY 1234/);

  const partial = await (await req('/search?q=MH12AB')).text();
  assert.match(partial, /No bills found/);

  const car = await (await req('/cars/KA01XY1234')).text();
  assert.match(car, /Bill date: 15 Mar 2024/);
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
