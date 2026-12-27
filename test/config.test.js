import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-cfg-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('database, photo and backup folders can each be set and are created', () => {
  const c = loadConfig({
    APP_PASSWORD: 'long-enough-pass',
    DATA_DIR: path.join(dir, 'db'),
    PHOTOS_DIR: path.join(dir, 'pics'),
    BACKUP_DIR: path.join(dir, 'bak'),
  });
  assert.equal(c.dbFile, path.join(dir, 'db', 'shree-motors.db'));
  assert.equal(c.photosDir, path.join(dir, 'pics'));
  assert.equal(c.backupDir, path.join(dir, 'bak'));
  for (const d of ['db', 'pics', 'bak']) assert.ok(fs.statSync(path.join(dir, d)).isDirectory());
});

test('photo and backup folders default to inside DATA_DIR', () => {
  const c = loadConfig({ APP_PASSWORD: 'long-enough-pass', DATA_DIR: dir });
  assert.equal(c.photosDir, path.join(dir, 'photos'));
  assert.equal(c.backupDir, path.join(dir, 'backups'));
});

test('password length: 8+ locally, 12+ in production', () => {
  assert.throws(() => loadConfig({ DATA_DIR: dir }), /APP_PASSWORD/);
  assert.throws(() => loadConfig({ DATA_DIR: dir, APP_PASSWORD: 'short' }), /8 characters/);
  assert.ok(loadConfig({ DATA_DIR: dir, APP_PASSWORD: 'eight-ch' }));
  assert.throws(() => loadConfig({ DATA_DIR: dir, APP_PASSWORD: 'eleven-char', NODE_ENV: 'production' }), /12 characters/);
  assert.ok(loadConfig({ DATA_DIR: dir, APP_PASSWORD: 'twelve-chars', NODE_ENV: 'production' }));
});

test('session secret is generated once and reused', () => {
  const a = loadConfig({ APP_PASSWORD: 'long-enough-pass', DATA_DIR: dir });
  const b = loadConfig({ APP_PASSWORD: 'long-enough-pass', DATA_DIR: dir });
  assert.equal(a.sessionSecret.length, 64);
  assert.equal(a.sessionSecret, b.sessionSecret);
});

test('backup schedule settings', () => {
  const base = { APP_PASSWORD: 'long-enough-pass', DATA_DIR: dir };
  assert.equal(loadConfig(base).backupHour, 2);
  assert.equal(loadConfig({ ...base, BACKUP_HOUR: '23' }).backupHour, 23);
  assert.equal(loadConfig({ ...base, BACKUP_HOUR: 'off' }).backupHour, null);
  assert.equal(loadConfig({ ...base, BACKUP_HOUR: '25' }).backupHour, null);
  assert.equal(loadConfig({ ...base, BACKUP_KEEP: '7' }).backupKeep, 7);
});

test('PUBLIC_URL is reduced to its origin, and must be a web address', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-cfg-'));
  try {
    const base = { DATA_DIR: dir, APP_PASSWORD: 'long-enough-password' };
    assert.equal(loadConfig(base).publicUrl, null);
    assert.equal(loadConfig({ ...base, PUBLIC_URL: 'https://Cars.Example.com/app/' }).publicUrl, 'https://cars.example.com');
    for (const bad of ['cars.example.com', 'ftp://cars.example.com', 'javascript:alert(1)']) {
      assert.throws(() => loadConfig({ ...base, PUBLIC_URL: bad }), /PUBLIC_URL/, bad);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
