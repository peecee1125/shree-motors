import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { openDb, createRepo } from '../src/db.js';
import {
  createBackup, listBackups, verifyBackup, restoreBackup, startBackupSchedule, touchHeartbeat, clearHeartbeat,
  backupIfDue, backupInBackground,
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
    return db.prepare('SELECT c.reg_no FROM bills b JOIN cars c ON c.id = b.car_id ORDER BY b.id').all().map((r) => r.reg_no);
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

test('an upload committed during the snapshot is mirrored before publication', () => {
  addBill('MH12AB1234', 'a');
  const db = openDb(config.dbFile);
  try {
    const connection = {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          run(file) {
            addBill('KA01XY1234', 'b');
            statement.run(file);
          },
        };
      },
    };
    const result = createBackup(config, { db: connection });
    assert.deepEqual(verifyBackup(config, result.name).missingPhotos, []);
    assert.equal(verifyBackup(config, result.name).bills, 2);
  } finally {
    db.close();
  }
});

test('a photo lost from the photos folder is reported, but the database backup is still saved', () => {
  addBill('MH12AB1234', 'a');
  addBill('KA01XY1234', 'b');
  fs.rmSync(path.join(config.photosDir, '2026/12/b-thumb.jpg'));
  const r = createBackup(config);
  assert.deepEqual(r.missingPhotos, ['2026/12/b-thumb.jpg']);
  assert.deepEqual(listBackups(config).map((b) => b.name), [r.name]);
  assert.deepEqual(verifyBackup(config, r.name), { name: r.name, bills: 2, missingPhotos: ['2026/12/b-thumb.jpg'] });
  assert.ok(!fs.readdirSync(path.join(config.backupDir, 'snapshots')).some((f) => f.endsWith('.partial')));
});

test('an older complete backup can be restored even when the current data has lost a photo', () => {
  addBill('MH12AB1234', 'a');
  const good = createBackup(config).name;
  nextSecond();
  addBill('KA01XY1234', 'b');
  fs.rmSync(path.join(config.photosDir, '2026/12/b.jpg'));
  const r = restoreBackup(config, good);
  assert.equal(r.restored, good);
  assert.ok(r.safetyBackup, 'the current data is still saved first');
  assert.deepEqual(billRegs(), ['MH12AB1234']);
});

test('a legacy database without thumbnail columns can be backed up and restored', () => {
  const db = new DatabaseSync(config.dbFile);
  db.exec(`CREATE TABLE bills (id INTEGER PRIMARY KEY, reg_no TEXT NOT NULL, bill_date TEXT,
      created_at TEXT NOT NULL, updated_at TEXT, deleted_at TEXT, source TEXT NOT NULL DEFAULT 'manual');
    CREATE TABLE photos (id INTEGER PRIMARY KEY, bill_id INTEGER NOT NULL REFERENCES bills(id),
      position INTEGER NOT NULL, file_path TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL);
    INSERT INTO bills (id, reg_no, created_at) VALUES (1, 'MH12AB1234', '2026-12-26T10:00:00.000Z');
    INSERT INTO photos VALUES (1, 1, 1, 'a.jpg', 'image/jpeg', 1)`);
  db.close();
  fs.writeFileSync(path.join(config.photosDir, 'a.jpg'), 'a');
  const result = createBackup(config);
  assert.deepEqual(verifyBackup(config, result.name).missingPhotos, []);
  nextSecond();
  assert.deepEqual(restoreBackup(config, result.name).missingPhotos, []);
  assert.deepEqual(billRegs(), ['MH12AB1234']);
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

test('a run of pre-upgrade backups (e.g. a failing upgrade restarting) never removes regular backups', () => {
  addBill('MH12AB1234', 'a');
  const regular = [];
  for (let i = 0; i < 3; i++) {
    regular.push(createBackup(config, { kind: 'auto' }).name);
    nextSecond();
  }
  for (let i = 0; i < 8; i++) {
    createBackup(config, { kind: 'before-upgrade' });
    nextSecond();
  }
  const kinds = listBackups(config).map((b) => b.kind);
  assert.equal(kinds.filter((k) => k === 'before-upgrade').length, 5);
  assert.deepEqual(listBackups(config).filter((b) => b.kind === 'auto').map((b) => b.name), regular.reverse());
  assert.equal(verifyBackup(config).name, regular[0], '"latest" means the newest regular backup');
});

test('restoring the oldest safety copy works even though the restore itself makes a new one', () => {
  addBill('MH12AB1234', 'a');
  nextSecond();
  const oldest = createBackup(config, { kind: 'before-restore' }).name;
  addBill('KA01XY1234', 'b');
  for (let i = 0; i < 4; i++) {
    nextSecond();
    createBackup(config, { kind: 'before-restore' });
  }
  nextSecond();
  const r = restoreBackup(config, oldest, { force: true });
  assert.equal(r.restored, oldest);
  assert.deepEqual(billRegs(), ['MH12AB1234']);
  assert.equal(listBackups(config).filter((b) => b.kind === 'before-restore').length, 5);
  assert.ok(!fs.existsSync(`${config.dbFile}.restoring`));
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

test('the daily backup runs once, after the set hour', async () => {
  addBill('MH12AB1234', 'a');
  const log = { log() {}, error(...a) { throw new Error(a.join(' ')); } };
  const run = async (cfg, kind) => createBackup(cfg, { kind });
  // 10:00 UTC is 15:30 in India, after the 02:00 backup hour.
  assert.equal((await backupIfDue(config, log, run)).name.endsWith('-auto.db'), true);
  assert.equal(await backupIfDue(config, log, run), null);
  assert.deepEqual(listBackups(config).map((b) => b.kind), ['auto']);

  fs.rmSync(path.join(config.backupDir, 'snapshots'), { recursive: true });
  assert.equal(await backupIfDue({ ...config, backupHour: 23 }, log, run), null);
  assert.deepEqual(listBackups(config), []);
});

test('the schedule marks the app as running and can be switched off', () => {
  startBackupSchedule({ ...config, backupHour: 23 }, { log() {}, error() {} })();
  assert.ok(fs.existsSync(path.join(config.dataDir, '.server-heartbeat')));
  fs.rmSync(path.join(config.dataDir, '.server-heartbeat'));
  startBackupSchedule({ ...config, backupHour: null })();
  assert.ok(!fs.existsSync(path.join(config.dataDir, '.server-heartbeat')));
});

test('a background backup runs on another thread; asking twice at once shares one backup', async () => {
  mock.timers.reset();
  addBill('MH12AB1234', 'a');
  const [a, b] = await Promise.all([backupInBackground(config, 'manual'), backupInBackground(config, 'manual')]);
  assert.equal(a.name, b.name);
  assert.equal(a.photosCopied, 2);
  assert.deepEqual(listBackups(config).map((x) => x.kind), ['manual']);
  assert.equal(verifyBackup(config).missingPhotos.length, 0);
  await assert.rejects(backupInBackground({ ...config, dbFile: path.join(dir, 'nope', 'x.db') }, 'manual'));
});

test('an interrupted backup never shows up as a finished one', () => {
  addBill('MH12AB1234', 'a');
  fs.mkdirSync(path.join(config.backupDir, 'snapshots'), { recursive: true });
  fs.writeFileSync(path.join(config.backupDir, 'snapshots', 'shree-motors-20261226-150000-auto.db.partial'), 'half');
  assert.deepEqual(listBackups(config), []);
  const r = createBackup(config, { kind: 'manual' });
  assert.deepEqual(fs.readdirSync(path.join(config.backupDir, 'snapshots')).filter((f) => f.endsWith('.partial')),
    ['shree-motors-20261226-150000-auto.db.partial']);
  assert.ok(r.name.endsWith('-manual.db'));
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
