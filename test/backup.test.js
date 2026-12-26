import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb, createRepo } from '../src/db.js';
import {
  createBackup, listBackups, verifyBackup, restoreBackup, startBackupSchedule, touchHeartbeat, clearHeartbeat,
} from '../src/backup.js';

let dir, config;

function makeConfig(root) {
  return {
    dataDir: path.join(root, 'data'),
    photosDir: path.join(root, 'photos'),
    backupDir: path.join(root, 'backups'),
    dbFile: path.join(root, 'data', 'shree-motors.db'),
    timeZone: 'Asia/Kolkata',
    backupKeep: 3,
    backupHour: 2,
  };
}

// Adds a bill with one photo (and thumbnail) on disk, like the app does.
function addBill(reg, name) {
  const rel = `2026/12/${name}.jpg`;
  const thumb = `2026/12/${name}-thumb.jpg`;
  fs.mkdirSync(path.join(config.photosDir, '2026/12'), { recursive: true });
  fs.writeFileSync(path.join(config.photosDir, rel), `photo ${name}`);
  fs.writeFileSync(path.join(config.photosDir, thumb), `thumb ${name}`);
  const db = openDb(config.dbFile);
  createRepo(db).createBill(reg, null, '2026-12-26', [{ filePath: rel, mimeType: 'image/jpeg', size: 1, thumbPath: thumb }]);
  db.close();
}

const billRegs = () => {
  const db = openDb(config.dbFile);
  try {
    return db.prepare('SELECT reg_no FROM bills ORDER BY id').all().map((r) => r.reg_no);
  } finally {
    db.close();
  }
};

// Snapshot names include the time to the second; step the clock so each backup gets its own name.
let clock;
const nextSecond = () => clock.tick(1000);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-bak-'));
  config = makeConfig(dir);
  for (const d of [config.dataDir, config.photosDir, config.backupDir]) fs.mkdirSync(d, { recursive: true });
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T10:00:00Z') });
  clock = mock.timers;
});
afterEach(() => {
  mock.timers.reset();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a backup copies the database and all photos, then verifies', () => {
  addBill('MH12AB1234', 'a');
  const r = createBackup(config);
  assert.equal(r.name, 'shree-motors-20261226-153000-manual.db');
  assert.equal(r.photosCopied, 2);
  assert.ok(fs.existsSync(path.join(config.backupDir, 'photos/2026/12/a.jpg')));
  assert.ok(fs.existsSync(path.join(config.backupDir, 'photos/2026/12/a-thumb.jpg')));
  assert.deepEqual(verifyBackup(config), { name: r.name, bills: 1, missingPhotos: [] });
});

test('later backups only copy new photos', () => {
  addBill('MH12AB1234', 'a');
  createBackup(config);
  addBill('KA01XY1234', 'b');
  nextSecond();
  assert.equal(createBackup(config).photosCopied, 2);
  nextSecond();
  assert.equal(createBackup(config).photosCopied, 0);
});

test('verify reports photos missing from the backup', () => {
  addBill('MH12AB1234', 'a');
  createBackup(config);
  fs.rmSync(path.join(config.backupDir, 'photos/2026/12/a.jpg'));
  assert.deepEqual(verifyBackup(config).missingPhotos, ['2026/12/a.jpg']);
});

test('old backups are pruned beyond BACKUP_KEEP, newest kept', () => {
  addBill('MH12AB1234', 'a');
  const names = [];
  for (let i = 0; i < 5; i++) {
    names.push(createBackup(config, { kind: i % 2 ? 'auto' : 'manual' }).name);
    nextSecond();
  }
  assert.deepEqual(listBackups(config).map((b) => b.name), names.slice(2).reverse());
  assert.equal(listBackups(config)[0].takenAt, '2026-12-26 15:30');
});

test('restore brings back the database and deleted photos, saving the current state first', () => {
  addBill('MH12AB1234', 'a');
  const good = createBackup(config).name;

  // Something goes wrong: a new bill is added and photo files are lost.
  addBill('KA01XY1234', 'b');
  fs.rmSync(path.join(config.photosDir, '2026/12/a.jpg'));
  fs.writeFileSync(`${config.dbFile}-wal`, 'stale');
  nextSecond();

  const r = restoreBackup(config, good);
  assert.equal(r.restored, good);
  assert.equal(r.bills, 1);
  assert.deepEqual(r.missingPhotos, []);
  assert.deepEqual(billRegs(), ['MH12AB1234']);
  assert.equal(fs.readFileSync(path.join(config.photosDir, '2026/12/a.jpg'), 'utf8'), 'photo a');
  assert.ok(!fs.existsSync(`${config.dbFile}-wal`));

  // The pre-restore state was kept, so the restore can be undone.
  assert.match(r.safetyBackup, /-before-restore\.db$/);
  nextSecond();
  restoreBackup(config, r.safetyBackup);
  assert.deepEqual(billRegs(), ['MH12AB1234', 'KA01XY1234']);
});

test('restore "latest" skips before-restore backups', () => {
  addBill('MH12AB1234', 'a');
  const first = createBackup(config).name;
  nextSecond();
  restoreBackup(config, 'latest');
  nextSecond();
  assert.equal(restoreBackup(config, 'latest').restored, first);
});

test('restore refuses while the app is running, unless forced', () => {
  addBill('MH12AB1234', 'a');
  createBackup(config);
  touchHeartbeat(config);
  assert.throws(() => restoreBackup(config), /running/);
  nextSecond();
  assert.ok(restoreBackup(config, 'latest', { force: true }));
  clearHeartbeat(config);
});

test('restore rejects missing and damaged backups without touching the database', () => {
  addBill('MH12AB1234', 'a');
  assert.throws(() => restoreBackup(config), /No backups/);
  assert.throws(() => restoreBackup(config, 'nope.db'), /not found/);
  const bad = path.join(config.backupDir, 'snapshots', 'shree-motors-20261201-000000-manual.db');
  fs.mkdirSync(path.dirname(bad), { recursive: true });
  fs.writeFileSync(bad, 'not a database');
  assert.throws(() => restoreBackup(config, path.basename(bad)));
  assert.deepEqual(billRegs(), ['MH12AB1234']);
});

test('the schedule backs up once a day after the set hour, using the open connection', () => {
  addBill('MH12AB1234', 'a');
  const db = openDb(config.dbFile);
  const log = { log() {}, error(...a) { throw new Error(a.join(' ')); } };
  try {
    // 10:00 UTC is 15:30 in India, after the 02:00 backup hour.
    startBackupSchedule(config, db, log)();
    startBackupSchedule(config, db, log)();
    assert.deepEqual(listBackups(config).map((b) => b.kind), ['auto']);
    assert.ok(fs.existsSync(path.join(config.dataDir, '.server-heartbeat')));

    fs.rmSync(path.join(config.backupDir, 'snapshots'), { recursive: true });
    startBackupSchedule({ ...config, backupHour: 23 }, db, log)();
    assert.deepEqual(listBackups(config), []);
    startBackupSchedule({ ...config, backupHour: null }, db, log)();
    assert.deepEqual(listBackups(config), []);
  } finally {
    db.close();
  }
});

test('command line: create, list, verify, restore', () => {
  mock.timers.reset();
  addBill('MH12AB1234', 'a');
  const env = { ...process.env, DATA_DIR: config.dataDir, PHOTOS_DIR: config.photosDir, BACKUP_DIR: config.backupDir };
  const run = (...args) => execFileSync(process.execPath, ['src/backup.js', ...args], { env, encoding: 'utf8' });
  assert.match(run('create'), /Created shree-motors-.*-manual\.db\. Copied 2 new photo files/);
  assert.match(run('list'), /-manual\.db .* manual/);
  assert.match(run('verify'), /1 bills, 0 missing photo files/);
  assert.match(run('restore', 'latest'), /Restored .* \(1 bills\)/);
  assert.throws(() => run('restore', 'missing.db'), /Backup not found/);
});
