import { DatabaseSync } from 'node:sqlite';

// Minutes ahead of UTC for a time zone right now, e.g. 330 for Asia/Kolkata.
function utcOffsetMinutes(timeZone) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(new Date()).find((p) => p.type === 'timeZoneName').value;
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

function addColumnIfMissing(db, table, column, type) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (cols.includes(column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  return true;
}

export function openDb(file, { timeZone = 'Asia/Kolkata' } = {}) {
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
  addColumnIfMissing(db, 'photos', 'thumb_path', 'TEXT');
  // Random id the phone sends with each new bill, so a retried upload doesn't save the bill twice.
  addColumnIfMissing(db, 'bills', 'client_id', 'TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_client_id ON bills(client_id) WHERE client_id IS NOT NULL');
  // Upload date in the workshop's time zone, so bills uploaded after midnight IST aren't dated the day before.
  if (addColumnIfMissing(db, 'bills', 'upload_date', 'TEXT')) {
    db.prepare(`UPDATE bills SET upload_date = date(created_at, ?) WHERE upload_date IS NULL`)
      .run(`${utcOffsetMinutes(timeZone)} minutes`);
  }
  return db;
}

// Bills sort by bill date when given, otherwise by upload date.
const SORT_DATE = `COALESCE(b.bill_date, b.upload_date)`;
const BILL_COLUMNS = `b.id, b.reg_no, b.bill_date, b.upload_date, b.created_at,
  (SELECT COUNT(*) FROM photos p WHERE p.bill_id = b.id) AS photo_count,
  (SELECT p.id FROM photos p WHERE p.bill_id = b.id ORDER BY p.position LIMIT 1) AS first_photo_id`;

// Letters and digits that are easy to mix up on a number plate count as the same when searching.
const CONFUSABLE = [['O', '0'], ['I', '1'], ['B', '8']];
export const fuzzyReg = (reg) => CONFUSABLE.reduce((s, [a, b]) => s.replaceAll(a, b), reg);
const fuzzySql = (col) => CONFUSABLE.reduce((s, [a, b]) => `REPLACE(${s}, '${a}', '${b}')`, col);

export function createRepo(db) {
  const q = {
    insertBill: db.prepare('INSERT INTO bills (reg_no, bill_date, upload_date, client_id) VALUES (?, ?, ?, ?)'),
    byClientId: db.prepare('SELECT id FROM bills WHERE client_id = ?'),
    insertPhoto: db.prepare(
      'INSERT INTO photos (bill_id, position, file_path, mime_type, size_bytes, thumb_path) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    getBill: db.prepare(`SELECT ${BILL_COLUMNS} FROM bills b WHERE b.id = ? AND b.deleted_at IS NULL`),
    billPhotos: db.prepare('SELECT id, position FROM photos WHERE bill_id = ? ORDER BY position'),
    getPhoto: db.prepare(`SELECT p.id, p.file_path, p.thumb_path, p.mime_type FROM photos p
      JOIN bills b ON b.id = p.bill_id WHERE p.id = ? AND b.deleted_at IS NULL`),
    billsForReg: db.prepare(`SELECT ${BILL_COLUMNS} FROM bills b
      WHERE b.reg_no = ? AND b.deleted_at IS NULL ORDER BY ${SORT_DATE} DESC, b.id DESC`),
    carsMatching: db.prepare(`SELECT b.reg_no, COUNT(*) AS bill_count, MAX(${SORT_DATE}) AS last_date,
        CASE WHEN b.reg_no = :q THEN 0 WHEN ${fuzzySql('b.reg_no')} LIKE :ends THEN 1 ELSE 2 END AS rank
      FROM bills b WHERE b.deleted_at IS NULL AND ${fuzzySql('b.reg_no')} LIKE :contains
      GROUP BY b.reg_no ORDER BY rank, last_date DESC LIMIT 50`),
    recent: db.prepare(`SELECT ${BILL_COLUMNS} FROM bills b WHERE b.deleted_at IS NULL
      ORDER BY b.created_at DESC, b.id DESC LIMIT ?`),
    sameDay: db.prepare(`SELECT COUNT(*) AS n FROM bills b
      WHERE b.reg_no = ? AND b.deleted_at IS NULL AND ${SORT_DATE} = ?`),
    updateReg: db.prepare(`UPDATE bills SET reg_no = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ? AND deleted_at IS NULL`),
    softDelete: db.prepare(`UPDATE bills SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ? AND deleted_at IS NULL`),
  };

  return {
    createBill(regNo, billDate, uploadDate, photos, clientId = null) {
      db.exec('BEGIN');
      try {
        const { lastInsertRowid } = q.insertBill.run(regNo, billDate || null, uploadDate, clientId);
        const billId = Number(lastInsertRowid);
        photos.forEach((p, i) =>
          q.insertPhoto.run(billId, i + 1, p.filePath, p.mimeType, p.size, p.thumbPath ?? null));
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
    billIdForClientId: (clientId) => (clientId ? q.byClientId.get(clientId)?.id ?? null : null),
    billsForReg: (reg) => q.billsForReg.all(reg),
    // Matches anywhere in the number; exact matches first, then numbers ending with the query.
    findCars(query) {
      const f = fuzzyReg(query);
      return q.carsMatching.all({ q: query, ends: `%${f}`, contains: `%${f}%` });
    },
    recentBills: (limit = 10) => q.recent.all(limit),
    countSameDay: (reg, date) => q.sameDay.get(reg, date).n,
    updateReg: (id, reg) => q.updateReg.run(reg, id).changes > 0,
    deleteBill: (id) => q.softDelete.run(id).changes > 0,
  };
}
