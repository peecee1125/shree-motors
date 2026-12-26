import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, createRepo, fuzzyReg } from '../src/db.js';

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
