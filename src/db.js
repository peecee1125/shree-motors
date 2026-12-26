import { DatabaseSync } from 'node:sqlite';

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS bills (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      reg_no      TEXT NOT NULL,
      bill_date   TEXT,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at  TEXT,
      deleted_at  TEXT,
      source      TEXT NOT NULL DEFAULT 'manual'
    );
    CREATE INDEX IF NOT EXISTS idx_bills_reg ON bills(reg_no);
    CREATE TABLE IF NOT EXISTS photos (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_id    INTEGER NOT NULL REFERENCES bills(id),
      position   INTEGER NOT NULL,
      file_path  TEXT NOT NULL,
      mime_type  TEXT NOT NULL,
      size_bytes INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_photos_bill ON photos(bill_id);
  `);
  return db;
}

// Bills sort by bill date when given, otherwise by upload date.
const SORT_DATE = `COALESCE(b.bill_date, substr(b.created_at, 1, 10))`;
const BILL_COLUMNS = `b.id, b.reg_no, b.bill_date, b.created_at,
  (SELECT COUNT(*) FROM photos p WHERE p.bill_id = b.id) AS photo_count,
  (SELECT p.id FROM photos p WHERE p.bill_id = b.id ORDER BY p.position LIMIT 1) AS first_photo_id`;

export function createRepo(db) {
  const q = {
    insertBill: db.prepare('INSERT INTO bills (reg_no, bill_date) VALUES (?, ?)'),
    insertPhoto: db.prepare(
      'INSERT INTO photos (bill_id, position, file_path, mime_type, size_bytes) VALUES (?, ?, ?, ?, ?)'
    ),
    getBill: db.prepare(`SELECT ${BILL_COLUMNS} FROM bills b WHERE b.id = ? AND b.deleted_at IS NULL`),
    billPhotos: db.prepare('SELECT id, position FROM photos WHERE bill_id = ? ORDER BY position'),
    getPhoto: db.prepare(`SELECT p.id, p.file_path, p.mime_type FROM photos p
      JOIN bills b ON b.id = p.bill_id WHERE p.id = ? AND b.deleted_at IS NULL`),
    billsForReg: db.prepare(`SELECT ${BILL_COLUMNS} FROM bills b
      WHERE b.reg_no = ? AND b.deleted_at IS NULL ORDER BY ${SORT_DATE} DESC, b.id DESC`),
    carsMatching: db.prepare(`SELECT b.reg_no, COUNT(*) AS bill_count, MAX(${SORT_DATE}) AS last_date
      FROM bills b WHERE b.deleted_at IS NULL AND (b.reg_no = ? OR b.reg_no LIKE ?)
      GROUP BY b.reg_no ORDER BY last_date DESC LIMIT 50`),
    recent: db.prepare(`SELECT ${BILL_COLUMNS} FROM bills b WHERE b.deleted_at IS NULL
      ORDER BY b.created_at DESC, b.id DESC LIMIT ?`),
    updateReg: db.prepare(`UPDATE bills SET reg_no = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ? AND deleted_at IS NULL`),
    softDelete: db.prepare(`UPDATE bills SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ? AND deleted_at IS NULL`),
  };

  return {
    createBill(regNo, billDate, photos) {
      db.exec('BEGIN');
      try {
        const { lastInsertRowid } = q.insertBill.run(regNo, billDate || null);
        const billId = Number(lastInsertRowid);
        photos.forEach((p, i) => q.insertPhoto.run(billId, i + 1, p.filePath, p.mimeType, p.size));
        db.exec('COMMIT');
        return billId;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    getBill(id) {
      const bill = q.getBill.get(id);
      if (bill) bill.photos = q.billPhotos.all(id);
      return bill;
    },
    getPhoto: (id) => q.getPhoto.get(id),
    billsForReg: (reg) => q.billsForReg.all(reg),
    // A 4-character query matches the end of any number; longer queries must match in full.
    findCars(query) {
      const suffix = query.length === 4 ? `%${query}` : query;
      return q.carsMatching.all(query, suffix);
    },
    recentBills: (limit = 10) => q.recent.all(limit),
    updateReg: (id, reg) => q.updateReg.run(reg, id).changes > 0,
    deleteBill: (id) => q.softDelete.run(id).changes > 0,
  };
}
