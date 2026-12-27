import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, createRepo, fuzzyReg, SCHEMA_VERSION } from '../src/db.js';

let dir, db, repo;
const photo = (name = 'a.jpg') => ({ filePath: name, mimeType: 'image/jpeg', size: 10 });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-db-'));
  db = openDb(path.join(dir, 'test.db'));
  repo = createRepo(db);
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bills for a car are newest first, by bill date or else upload date', () => {
  const older = repo.createBill('MH12AB1234', '2024-01-10', '2026-12-01', [photo()]);
  const newest = repo.createBill('MH12AB1234', null, '2026-12-20', [photo()]);
  const middle = repo.createBill('MH12AB1234', '2025-06-01', '2026-12-21', [photo()]);
  assert.deepEqual(repo.billsForReg('MH12AB1234').map((b) => b.id), [newest, middle, older]);
});

test('createBill stores pages in order with optional thumbnails', () => {
  const id = repo.createBill('MH12AB1234', null, '2026-12-26', [
    { ...photo('p1.jpg'), thumbPath: 'p1-thumb.jpg' },
    photo('p2.jpg'),
  ]);
  const bill = repo.getBill(id);
  assert.equal(bill.photo_count, 2);
  assert.deepEqual(bill.photos.map((p) => p.position), [1, 2]);
  assert.equal(repo.getPhoto(bill.photos[0].id).thumb_path, 'p1-thumb.jpg');
  assert.equal(repo.getPhoto(bill.photos[1].id).thumb_path, null);
  assert.equal(bill.first_photo_id, bill.photos[0].id);
});

test('createBill rolls back if a photo row fails', () => {
  assert.throws(() => repo.createBill('MH12AB1234', null, '2026-12-26', [photo(), { filePath: null }]));
  assert.equal(repo.billsForReg('MH12AB1234').length, 0);
});

test('findCars: exact first, then numbers ending with the query, then anywhere', () => {
  repo.createBill('KA011234XY', null, '2026-12-25', [photo()]);
  repo.createBill('KA01XY1234', null, '2026-12-01', [photo()]);
  repo.createBill('MH12AB1234', null, '2026-12-20', [photo()]);
  repo.createBill('DL3CAB9876', null, '2026-12-20', [photo()]);

  assert.deepEqual(repo.findCars('1234').map((c) => c.reg_no), ['MH12AB1234', 'KA01XY1234', 'KA011234XY']);
  assert.deepEqual(repo.findCars('MH12AB').map((c) => c.reg_no), ['MH12AB1234']);
  assert.deepEqual(repo.findCars('9999'), []);
});

test('findCars treats O/0, I/1 and B/8 as the same', () => {
  repo.createBill('MH12AB1034', null, '2026-12-20', [photo()]);
  assert.equal(fuzzyReg('MHI2A81O34'), 'MH12A81034');
  assert.deepEqual(repo.findCars('MHI2A81O34').map((c) => c.reg_no), ['MH12AB1034']);
  assert.deepEqual(repo.findCars('1O34').map((c) => c.reg_no), ['MH12AB1034']);
});

test('findCars groups bills per car with count and latest date', () => {
  repo.createBill('MH12AB1234', '2025-01-01', '2026-12-01', [photo()]);
  repo.createBill('MH12AB1234', null, '2026-12-20', [photo()]);
  const [car] = repo.findCars('MH12AB1234');
  assert.equal(car.bill_count, 2);
  assert.equal(car.last_date, '2026-12-20');
});

test('countSameDay matches bill date, or upload date when there is no bill date', () => {
  repo.createBill('MH12AB1234', null, '2026-12-26', [photo()]);
  repo.createBill('MH12AB1234', '2026-11-01', '2026-12-26', [photo()]);
  assert.equal(repo.countSameDay('MH12AB1234', '2026-12-26'), 1);
  assert.equal(repo.countSameDay('MH12AB1234', '2026-11-01'), 1);
  assert.equal(repo.countSameDay('KA01XY1234', '2026-12-26'), 0);
});

test('deleted bills are hidden everywhere, and their photos too', () => {
  const id = repo.createBill('MH12AB1234', null, '2026-12-26', [photo()]);
  const photoId = repo.getBill(id).photos[0].id;
  assert.ok(repo.deleteBill(id));
  assert.ok(!repo.deleteBill(id));
  assert.equal(repo.getBill(id), undefined);
  assert.equal(repo.getPhoto(photoId), undefined);
  assert.deepEqual(repo.findCars('1234'), []);
  assert.deepEqual(repo.recentBills(), []);
  assert.equal(repo.countSameDay('MH12AB1234', '2026-12-26'), 0);
  assert.ok(!repo.updateReg(id, 'KA01XY1234'));
});

test('upgrading an older database adds columns and dates past uploads in workshop time', () => {
  db.close();
  const file = path.join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE bills (id INTEGER PRIMARY KEY AUTOINCREMENT, reg_no TEXT NOT NULL, bill_date TEXT,
      created_at TEXT NOT NULL, updated_at TEXT, deleted_at TEXT, source TEXT NOT NULL DEFAULT 'manual');
    CREATE TABLE photos (id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id INTEGER NOT NULL, position INTEGER NOT NULL,
      file_path TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL);
    -- 20:00 UTC on 25 Dec is 01:30 on 26 Dec in India.
    INSERT INTO bills (reg_no, created_at) VALUES ('MH12AB1234', '2026-12-25T20:00:00.000Z');`);
  old.close();

  db = openDb(file, { timeZone: 'Asia/Kolkata' });
  repo = createRepo(db);
  assert.equal(repo.billsForReg('MH12AB1234')[0].upload_date, '2026-12-26');
  openDb(file).close(); // running the upgrade twice is harmless
});

// A database as the app left it before schema versioning (user_version 0).
function legacyDb(file, extraSql = '') {
  const old = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  old.exec(`CREATE TABLE bills (id INTEGER PRIMARY KEY AUTOINCREMENT, reg_no TEXT NOT NULL, bill_date TEXT,
      created_at TEXT NOT NULL, updated_at TEXT, deleted_at TEXT, source TEXT NOT NULL DEFAULT 'manual',
      client_id TEXT, upload_date TEXT);
    CREATE INDEX idx_bills_reg ON bills(reg_no);
    CREATE UNIQUE INDEX idx_bills_client_id ON bills(client_id) WHERE client_id IS NOT NULL;
    CREATE TABLE photos (id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id INTEGER NOT NULL REFERENCES bills(id),
      position INTEGER NOT NULL, file_path TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL,
      thumb_path TEXT);
    INSERT INTO bills (id, reg_no, bill_date, created_at, upload_date, client_id) VALUES
      (1, 'MH12AB1234', '2025-01-01', '2026-01-01T10:00:00.000Z', '2026-01-01', 'c1'),
      (2, 'KA01XY1234', NULL, '2026-02-01T10:00:00.000Z', '2026-02-01', NULL),
      (5, 'MH12AB1234', NULL, '2026-03-01T10:00:00.000Z', '2026-03-01', NULL);
    UPDATE bills SET deleted_at = '2026-03-02T00:00:00.000Z' WHERE id = 2;
    INSERT INTO photos (bill_id, position, file_path, mime_type, size_bytes) VALUES
      (1, 1, 'a.jpg', 'image/jpeg', 1), (1, 2, 'b.jpg', 'image/jpeg', 1), (5, 1, 'c.jpg', 'image/jpeg', 1);
    ${extraSql}`);
  old.close();
}

test('a new database starts at the latest schema, and reopening changes nothing', () => {
  const version = () => db.prepare('PRAGMA user_version').get().user_version;
  assert.equal(version(), SCHEMA_VERSION);
  let called = false;
  openDb(path.join(dir, 'test.db'), { beforeUpgrade: () => { called = true; } }).close();
  assert.equal(called, false);
});

test('upgrading a pre-versioning database keeps every bill, photo and id, with each car stored once', () => {
  db.close();
  const file = path.join(dir, 'legacy.db');
  legacyDb(file);
  const calls = [];
  db = openDb(file, { beforeUpgrade: (conn, from, to) => calls.push([from, to]) });
  repo = createRepo(db);

  assert.deepEqual(calls, [[0, SCHEMA_VERSION]]);
  assert.deepEqual(db.prepare('SELECT reg_no, reg_fuzzy FROM cars ORDER BY id').all().map((r) => ({ ...r })),
    [{ reg_no: 'MH12AB1234', reg_fuzzy: 'MH12A81234' }, { reg_no: 'KA01XY1234', reg_fuzzy: 'KA01XY1234' }]);
  assert.deepEqual(repo.billsForReg('MH12AB1234').map((b) => b.id), [5, 1]);
  assert.equal(repo.getBill(1).photo_count, 2);
  assert.equal(repo.getBill(2), undefined, 'deleted bills stay deleted');
  assert.equal(repo.billIdForClientId('c1'), 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  // New bills continue after the highest old id, so links to old bills never point at new ones.
  assert.equal(repo.createBill('MH12AB1234', null, '2026-12-26', [photo()]), 6);
  db.close();
  db = openDb(file, { beforeUpgrade: () => assert.fail('already upgraded') });
});

test('an upgrade that fails leaves the database exactly as it was', () => {
  db.close();
  const file = path.join(dir, 'broken.db');
  // A photo pointing at a bill that doesn't exist: the upgrade's link check must refuse it.
  legacyDb(file, "INSERT INTO photos (bill_id, position, file_path, mime_type, size_bytes) VALUES (99, 1, 'x.jpg', 'image/jpeg', 1);");
  assert.throws(() => openDb(file), /broken links/);
  const raw = new DatabaseSync(file);
  assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM bills WHERE reg_no IS NOT NULL').get().n, 3);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'cars'").get().n, 0);
  raw.close();
  db = openDb(path.join(dir, 'test.db'));
});

test('a database from a newer app version is refused instead of being misread', () => {
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
  assert.throws(() => openDb(path.join(dir, 'test.db')), /newer version of the app/);
});

test('changing a bill\'s number moves it to that car and records which device did what', () => {
  const dev = repo.addDevice('hash-1', 'iPhone · Safari', 'UA');
  const id = repo.createBill('MH12AB1234', null, '2026-12-26', [{ ...photo(), sha256: 'abc' }], { deviceId: dev });
  assert.ok(repo.updateReg(id, 'MH12AB1235', dev));
  assert.deepEqual(repo.billsForReg('MH12AB1234'), []);
  assert.deepEqual(repo.billsForReg('MH12AB1235').map((b) => b.id), [id]);
  assert.deepEqual(repo.findCars('1234'), [], 'a car with no bills left is not offered in search');
  assert.ok(repo.deleteBill(id, dev));
  const row = db.prepare('SELECT created_by, updated_by, deleted_by FROM bills WHERE id = ?').get(id);
  assert.deepEqual({ ...row }, { created_by: dev, updated_by: dev, deleted_by: dev });
  assert.equal(db.prepare('SELECT sha256 FROM photos WHERE bill_id = ?').get(id).sha256, 'abc');
});

test('searches and lists use indexes instead of reading every bill', () => {
  const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join(' | ');
  const recent = plan(`SELECT b.id FROM bills b JOIN cars c ON c.id = b.car_id WHERE b.deleted_at IS NULL
    ORDER BY b.created_at DESC, b.id DESC LIMIT 10`);
  assert.match(recent, /idx_bills_recent/);
  assert.doesNotMatch(recent, /TEMP B-TREE/);
  assert.match(plan("SELECT b.id FROM bills b JOIN cars c ON c.id = b.car_id WHERE c.reg_no = 'X'"), /idx_bills_car/);
});

test('a test copy from the early passkey build keeps its passkeys when upgraded', () => {
  db.close();
  const file = path.join(dir, 'early-passkeys.db');
  db = openDb(file);
  // Roll back to schema 4 with the passkeys table as the first passkey build made it (no device link).
  db.exec(`DROP TABLE passkeys; ALTER TABLE devices DROP COLUMN signed_out_at; PRAGMA user_version = 4;
    CREATE TABLE passkeys (id INTEGER PRIMARY KEY AUTOINCREMENT, credential_id TEXT NOT NULL UNIQUE,
      public_key BLOB NOT NULL, counter INTEGER NOT NULL DEFAULT 0, transports TEXT NOT NULL DEFAULT '[]',
      label TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT 'x', last_used_at TEXT);
    INSERT INTO passkeys (credential_id, public_key, label) VALUES ('cred-1', x'01', 'Old phone');`);
  db.close();
  db = openDb(file);
  repo = createRepo(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.deepEqual(repo.listPasskeys().map((p) => [p.label, p.device_id]), [['Old phone', null]]);
});
