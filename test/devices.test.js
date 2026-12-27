import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, createRepo } from '../src/db.js';
import { createDevices, deviceLabel } from '../src/devices.js';

let dir, db, repo;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-dev-'));
  db = openDb(path.join(dir, 'test.db'));
  repo = createRepo(db);
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// Minimal request/response pair; returns the cookie the "browser" now has.
function visit(identify, { cookie = '', ua = 'UA', secure = false } = {}) {
  const set = [];
  const req = { headers: { cookie, 'user-agent': ua }, secure };
  const res = { append: (name, value) => set.push(value) };
  const id = identify(req, res);
  return { id, set, cookie: set.length ? set[0].split(';')[0] : cookie };
}

test('device names come from the browser', () => {
  const ua = {
    iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
    iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
    edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
  };
  assert.equal(deviceLabel(ua.iphoneSafari), 'iPhone · Safari');
  assert.equal(deviceLabel(ua.iphoneChrome), 'iPhone · Chrome');
  assert.equal(deviceLabel(ua.android), 'Android · Chrome');
  assert.equal(deviceLabel(ua.edge), 'Windows · Edge');
  assert.equal(deviceLabel(''), 'Unknown device');
});

test('a browser is registered once and recognised by its cookie; only the hash is stored', () => {
  const identify = createDevices(repo);
  const first = visit(identify, { ua: 'Mozilla/5.0 (iPhone; …) Safari/604.1', secure: true });
  assert.match(first.set[0], /^sm_dev=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=34560000; Secure$/);
  const again = visit(identify, { cookie: first.cookie });
  assert.equal(again.id, first.id);
  assert.deepEqual(again.set, [], 'no new cookie or write on every request');

  const row = db.prepare('SELECT * FROM devices').get();
  assert.equal(row.label, 'iPhone · Safari');
  assert.ok(!row.token_hash.includes(first.cookie.split('=')[1]));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 1);
});

test('unknown or malformed device cookies get a new device', () => {
  const identify = createDevices(repo);
  const a = visit(identify, { cookie: `sm_dev=${'x'.repeat(43)}` });
  const b = visit(identify, { cookie: 'sm_dev=short' });
  assert.notEqual(a.id, b.id);
  assert.equal(a.set.length, 1);
  assert.equal(b.set.length, 1);
});

test('last seen is updated at most hourly, which also renews the cookie', () => {
  let now = Date.now();
  const identify = createDevices(repo, { now: () => now });
  const first = visit(identify);
  now += 30 * 60 * 1000;
  assert.deepEqual(visit(identify, { cookie: first.cookie }).set, []);
  now += 2 * 3600 * 1000;
  const later = visit(identify, { cookie: first.cookie });
  assert.equal(later.id, first.id);
  assert.equal(later.cookie, first.cookie, 'same id, longer expiry');
});
