import { DatabaseSync } from 'node:sqlite';

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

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

// Letters and digits that are easy to mix up on a number plate count as the same when searching.
// cars.reg_fuzzy stores this form; changing the list needs a migration that recomputes it.
const CONFUSABLE = [['O', '0'], ['I', '1'], ['B', '8']];
export const fuzzyReg = (reg) => CONFUSABLE.reduce((s, [a, b]) => s.replaceAll(a, b), reg);
const fuzzySql = (col) => CONFUSABLE.reduce((s, [a, b]) => `REPLACE(${s}, '${a}', '${b}')`, col);

// Schema upgrades, applied in order; PRAGMA user_version records how many have run.
// Never edit one that has shipped: add a new one at the end.
const MIGRATIONS = [
  // 1. Schema from before versioning. Tolerates databases that already have some or all of it.
  (db, { timeZone }) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS bills (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        reg_no      TEXT NOT NULL,
        bill_date   TEXT,
        created_at  TEXT NOT NULL DEFAULT (${NOW}),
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
    addColumnIfMissing(db, 'bills', 'client_id', 'TEXT');
    // Upload date in the workshop's time zone, so bills uploaded after midnight IST aren't dated the day before.
    if (addColumnIfMissing(db, 'bills', 'upload_date', 'TEXT')) {
      db.prepare('UPDATE bills SET upload_date = date(created_at, ?) WHERE upload_date IS NULL')
        .run(`${utcOffsetMinutes(timeZone)} minutes`);
    }
  },

  // 2. One row per browser that has signed in, so changes can be traced to a phone.
  //    Passkeys and staff logins can later point at these rows.
  (db) => db.exec(`
    CREATE TABLE devices (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash   TEXT NOT NULL UNIQUE,
      label        TEXT NOT NULL,
      user_agent   TEXT,
      created_at   TEXT NOT NULL DEFAULT (${NOW}),
      last_seen_at TEXT NOT NULL DEFAULT (${NOW})
    );
  `),

  // 3. Cars become their own rows (customer details and reminders will hang off them), and bills record
  //    which device created, edited or deleted them. SQLite can't add NOT NULL/foreign-key columns in place,
  //    so bills is rebuilt with the same ids.
  (db) => db.exec(`
    CREATE TABLE cars (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      reg_no     TEXT NOT NULL UNIQUE,
      reg_fuzzy  TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (${NOW})
    );
    INSERT INTO cars (reg_no, reg_fuzzy, created_at)
      SELECT reg_no, ${fuzzySql('reg_no')}, MIN(created_at) FROM bills GROUP BY reg_no ORDER BY MIN(id);

    CREATE TABLE bills_new (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      car_id      INTEGER NOT NULL REFERENCES cars(id),
      bill_date   TEXT,
      upload_date TEXT NOT NULL,
      source      TEXT NOT NULL DEFAULT 'manual',
      client_id   TEXT,
      created_at  TEXT NOT NULL DEFAULT (${NOW}),
      created_by  INTEGER REFERENCES devices(id),
      updated_at  TEXT,
      updated_by  INTEGER REFERENCES devices(id),
      deleted_at  TEXT,
      deleted_by  INTEGER REFERENCES devices(id)
    );
    INSERT INTO bills_new (id, car_id, bill_date, upload_date, source, client_id, created_at, updated_at, deleted_at)
      SELECT b.id, c.id, b.bill_date, COALESCE(b.upload_date, date(b.created_at)), b.source, b.client_id,
        b.created_at, b.updated_at, b.deleted_at
      FROM bills b JOIN cars c ON c.reg_no = b.reg_no;
    DROP TABLE bills;
    ALTER TABLE bills_new RENAME TO bills;

    CREATE INDEX idx_bills_car ON bills(car_id);
    CREATE UNIQUE INDEX idx_bills_client_id ON bills(client_id) WHERE client_id IS NOT NULL;
    -- "Recently added" list without sorting every bill.
    CREATE INDEX idx_bills_recent ON bills(created_at DESC, id DESC) WHERE deleted_at IS NULL;
  `),

  // 4. Fingerprint of each stored photo, to spot the same file being imported twice.
  (db) => db.exec(`
    ALTER TABLE photos ADD COLUMN sha256 TEXT;
    CREATE INDEX idx_photos_sha256 ON photos(sha256);
  `),

  // 5. Passkeys (fingerprint / Face ID sign-in), each linked to the device that added it.
  //    IF NOT EXISTS: test copies made by an early passkey build already have the table without device_id.
  (db) => db.exec(`
    CREATE TABLE IF NOT EXISTS passkeys (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      credential_id TEXT NOT NULL UNIQUE,
      public_key    BLOB NOT NULL,
      counter       INTEGER NOT NULL DEFAULT 0,
      transports    TEXT NOT NULL DEFAULT '[]',
      label         TEXT NOT NULL,
      created_at    TEXT NOT NULL DEFAULT (${NOW}),
      last_used_at  TEXT
    );
    ALTER TABLE passkeys ADD COLUMN device_id INTEGER REFERENCES devices(id);
    CREATE INDEX idx_passkeys_device ON passkeys(device_id);
  `),

  // 6. An admin can sign a device out: its sessions from before this time stop working.
  (db) => db.exec('ALTER TABLE devices ADD COLUMN signed_out_at TEXT'),
];

export const SCHEMA_VERSION = MIGRATIONS.length;

const hasTable = (db, name) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

function migrate(db, { timeZone, beforeUpgrade }) {
  const from = db.prepare('PRAGMA user_version').get().user_version;
  if (from > SCHEMA_VERSION) {
    throw new Error(`The database is from a newer version of the app (schema ${from}, this app knows ${SCHEMA_VERSION}). `
      + 'Run the newer version, or restore a backup taken before the upgrade.');
  }
  if (from === SCHEMA_VERSION) return;
  if (hasTable(db, 'bills')) beforeUpgrade?.(db, from, SCHEMA_VERSION);

  // Foreign keys are off while tables are rebuilt and checked before committing.
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let v = from; v < SCHEMA_VERSION; v++) {
      MIGRATIONS[v](db, { timeZone });
      db.exec(`PRAGMA user_version = ${v + 1}`);
    }
    const broken = db.prepare('PRAGMA foreign_key_check').all();
    if (broken.length) throw new Error(`Upgrade left ${broken.length} broken links, e.g. ${JSON.stringify(broken[0])}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

// beforeUpgrade(db, fromVersion, toVersion) runs before an existing database is upgraded (e.g. to back it up).
export function openDb(file, { timeZone = 'Asia/Kolkata', beforeUpgrade } = {}) {
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
    `);
    migrate(db, { timeZone, beforeUpgrade });
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

// Bills sort by bill date when given, otherwise by upload date.
export const SORT_DATE = `COALESCE(b.bill_date, b.upload_date)`;
const BILLS = `bills b JOIN cars c ON c.id = b.car_id`;
const BILL_COLUMNS = `b.id, c.reg_no, b.bill_date, b.upload_date, b.created_at,
  (SELECT COUNT(*) FROM photos p WHERE p.bill_id = b.id) AS photo_count,
  (SELECT p.id FROM photos p WHERE p.bill_id = b.id ORDER BY p.position LIMIT 1) AS first_photo_id`;

export function createRepo(db) {
  const q = {
    insertCar: db.prepare('INSERT INTO cars (reg_no, reg_fuzzy) VALUES (?, ?) ON CONFLICT(reg_no) DO NOTHING'),
    carId: db.prepare('SELECT id FROM cars WHERE reg_no = ?'),
    insertBill: db.prepare(
      'INSERT INTO bills (car_id, bill_date, upload_date, client_id, created_by) VALUES (?, ?, ?, ?, ?)'
    ),
    byClientId: db.prepare('SELECT id FROM bills WHERE client_id = ?'),
    insertPhoto: db.prepare(`INSERT INTO photos (bill_id, position, file_path, mime_type, size_bytes, thumb_path, sha256)
      VALUES (?, ?, ?, ?, ?, ?, ?)`),
    getBill: db.prepare(`SELECT ${BILL_COLUMNS} FROM ${BILLS} WHERE b.id = ? AND b.deleted_at IS NULL`),
    getDeletedBill: db.prepare(`SELECT ${BILL_COLUMNS}, b.deleted_at FROM ${BILLS}
      WHERE b.id = ? AND b.deleted_at IS NOT NULL`),
    deletedBills: db.prepare(`SELECT ${BILL_COLUMNS}, b.deleted_at, d.label AS deleted_by_label FROM ${BILLS}
      LEFT JOIN devices d ON d.id = b.deleted_by WHERE b.deleted_at IS NOT NULL ORDER BY b.deleted_at DESC, b.id DESC`),
    undelete: db.prepare(`UPDATE bills SET deleted_at = NULL, deleted_by = NULL, updated_at = ${NOW}, updated_by = ?
      WHERE id = ? AND deleted_at IS NOT NULL`),
    anyPhoto: db.prepare('SELECT id, file_path, thumb_path, mime_type FROM photos WHERE id = ?'),
    billPhotos: db.prepare('SELECT id, position FROM photos WHERE bill_id = ? ORDER BY position'),
    getPhoto: db.prepare(`SELECT p.id, p.file_path, p.thumb_path, p.mime_type FROM photos p
      JOIN bills b ON b.id = p.bill_id WHERE p.id = ? AND b.deleted_at IS NULL`),
    billsForReg: db.prepare(`SELECT ${BILL_COLUMNS} FROM ${BILLS}
      WHERE c.reg_no = ? AND b.deleted_at IS NULL ORDER BY ${SORT_DATE} DESC, b.id DESC`),
    carsMatching: db.prepare(`SELECT c.reg_no, COUNT(*) AS bill_count, MAX(${SORT_DATE}) AS last_date,
        CASE WHEN c.reg_no = :q THEN 0 WHEN c.reg_fuzzy LIKE :ends THEN 1 ELSE 2 END AS rank
      FROM ${BILLS} WHERE b.deleted_at IS NULL AND c.reg_fuzzy LIKE :contains
      GROUP BY c.id ORDER BY rank, last_date DESC LIMIT 50`),
    recent: db.prepare(`SELECT ${BILL_COLUMNS} FROM ${BILLS} WHERE b.deleted_at IS NULL
      ORDER BY b.created_at DESC, b.id DESC LIMIT ?`),
    sameDay: db.prepare(`SELECT COUNT(*) AS n FROM ${BILLS}
      WHERE c.reg_no = ? AND b.deleted_at IS NULL AND ${SORT_DATE} = ?`),
    updateCar: db.prepare(`UPDATE bills SET car_id = ?, updated_at = ${NOW}, updated_by = ?
      WHERE id = ? AND deleted_at IS NULL`),
    softDelete: db.prepare(`UPDATE bills SET deleted_at = ${NOW}, deleted_by = ? WHERE id = ? AND deleted_at IS NULL`),
    photosWithoutHash: db.prepare(
      'SELECT id, file_path FROM photos WHERE sha256 IS NULL AND id > ? ORDER BY id LIMIT ?'
    ),
    setPhotoHash: db.prepare('UPDATE photos SET sha256 = ? WHERE id = ?'),
    insertDevice: db.prepare('INSERT INTO devices (token_hash, label, user_agent) VALUES (?, ?, ?)'),
    deviceByToken: db.prepare('SELECT id, last_seen_at FROM devices WHERE token_hash = ?'),
    deviceSeen: db.prepare(`UPDATE devices SET last_seen_at = ${NOW} WHERE id = ?`),
    listDevices: db.prepare(`SELECT d.id, d.label, d.user_agent, d.created_at, d.last_seen_at, d.signed_out_at,
        (SELECT COUNT(*) FROM bills b WHERE b.created_by = d.id) AS bills_added,
        (SELECT COUNT(*) FROM passkeys p WHERE p.device_id = d.id) AS passkey_count
      FROM devices d ORDER BY d.last_seen_at DESC, d.id DESC`),
    getDevice: db.prepare('SELECT id, label, created_at, last_seen_at, signed_out_at FROM devices WHERE id = ?'),
    renameDevice: db.prepare('UPDATE devices SET label = ? WHERE id = ?'),
    signOutDevice: db.prepare(`UPDATE devices SET signed_out_at = ${NOW} WHERE id = ?`),
    deletePasskeysOfDevice: db.prepare('DELETE FROM passkeys WHERE device_id = ?'),
    counts: db.prepare(`SELECT
        (SELECT COUNT(*) FROM bills WHERE deleted_at IS NULL) AS bills,
        (SELECT COUNT(*) FROM bills WHERE deleted_at IS NOT NULL) AS deleted_bills,
        (SELECT COUNT(*) FROM cars c WHERE EXISTS (SELECT 1 FROM bills b WHERE b.car_id = c.id AND b.deleted_at IS NULL)) AS cars,
        (SELECT COUNT(*) FROM photos) AS photos,
        (SELECT COALESCE(SUM(size_bytes), 0) FROM photos) AS photo_bytes,
        (SELECT COUNT(*) FROM devices) AS devices,
        (SELECT COUNT(*) FROM passkeys) AS passkeys`),
    listPasskeys: db.prepare(`SELECT p.id, p.credential_id, p.transports, p.label, p.device_id, d.label AS device_label,
        p.created_at, p.last_used_at
      FROM passkeys p LEFT JOIN devices d ON d.id = p.device_id ORDER BY p.id`),
    getPasskey: db.prepare('SELECT id, label, device_id FROM passkeys WHERE id = ?'),
    passkeyByCredential: db.prepare('SELECT * FROM passkeys WHERE credential_id = ?'),
    insertPasskey: db.prepare(`INSERT INTO passkeys (credential_id, public_key, counter, transports, label, device_id)
      VALUES (?, ?, ?, ?, ?, ?)`),
    passkeyUsed: db.prepare(`UPDATE passkeys SET counter = ?, last_used_at = ${NOW} WHERE id = ?`),
    deletePasskey: db.prepare('DELETE FROM passkeys WHERE id = ?'),
  };
  const parseTransports = (row) => row && { ...row, transports: JSON.parse(row.transports) };

  const carIdFor = (reg) => {
    q.insertCar.run(reg, fuzzyReg(reg));
    return q.carId.get(reg).id;
  };

  return {
    // opts: clientId (random id from the phone, so a retried upload isn't saved twice), deviceId.
    createBill(regNo, billDate, uploadDate, photos, { clientId = null, deviceId = null } = {}) {
      db.exec('BEGIN');
      try {
        const { lastInsertRowid } = q.insertBill.run(carIdFor(regNo), billDate || null, uploadDate, clientId, deviceId);
        const billId = Number(lastInsertRowid);
        photos.forEach((p, i) => q.insertPhoto.run(
          billId, i + 1, p.filePath, p.mimeType, p.size, p.thumbPath ?? null, p.sha256 ?? null));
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
    // Admin: deleted bills stay in the database and can be brought back.
    deletedBills: () => q.deletedBills.all(),
    getDeletedBill(id) {
      const bill = q.getDeletedBill.get(id);
      if (bill) bill.photos = q.billPhotos.all(id);
      return bill;
    },
    undeleteBill: (id, deviceId = null) => q.undelete.run(deviceId, id).changes > 0,
    photoIncludingDeleted: (id) => q.anyPhoto.get(id),
    billIdForClientId: (clientId) => (clientId ? q.byClientId.get(clientId)?.id ?? null : null),
    billsForReg: (reg) => q.billsForReg.all(reg),
    // Matches anywhere in the number; exact matches first, then numbers ending with the query.
    findCars(query) {
      const f = fuzzyReg(query);
      return q.carsMatching.all({ q: query, ends: `%${f}`, contains: `%${f}%` });
    },
    recentBills: (limit = 10) => q.recent.all(limit),
    countSameDay: (reg, date) => q.sameDay.get(reg, date).n,
    // Moves the bill to the car with this number (created if new).
    updateReg(id, reg, deviceId = null) {
      db.exec('BEGIN');
      try {
        const changed = q.updateCar.run(carIdFor(reg), deviceId, id).changes > 0;
        db.exec(changed ? 'COMMIT' : 'ROLLBACK');
        return changed;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    deleteBill: (id, deviceId = null) => q.softDelete.run(deviceId, id).changes > 0,
    photosWithoutHash: (afterId = 0, limit = 100) => q.photosWithoutHash.all(afterId, limit),
    setPhotoHash: (id, sha256) => q.setPhotoHash.run(sha256, id),
    addDevice: (tokenHash, label, userAgent) =>
      Number(q.insertDevice.run(tokenHash, label, userAgent ?? null).lastInsertRowid),
    deviceByToken: (tokenHash) => q.deviceByToken.get(tokenHash),
    deviceSeen: (id) => q.deviceSeen.run(id),
    listDevices: () => q.listDevices.all(),
    getDevice: (id) => q.getDevice.get(id),
    renameDevice: (id, label) => q.renameDevice.run(label, id).changes > 0,
    // Ends the device's sessions; with removePasskeys its passkeys go too, so it can't sign straight back in.
    signOutDevice(id, { removePasskeys = false } = {}) {
      db.exec('BEGIN');
      try {
        const changed = q.signOutDevice.run(id).changes > 0;
        const passkeys = removePasskeys ? q.deletePasskeysOfDevice.run(id).changes : 0;
        db.exec('COMMIT');
        return { changed, passkeys };
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    counts: () => ({ ...q.counts.get() }),
    listPasskeys: () => q.listPasskeys.all().map(parseTransports),
    getPasskey: (id) => q.getPasskey.get(id),
    passkeyByCredential: (credentialId) => parseTransports(q.passkeyByCredential.get(credentialId)),
    addPasskey: ({ credentialId, publicKey, counter, transports, label, deviceId = null }) => Number(q.insertPasskey
      .run(credentialId, publicKey, counter, JSON.stringify(transports ?? []), label, deviceId).lastInsertRowid),
    passkeyUsed: (id, counter) => q.passkeyUsed.run(counter, id),
    deletePasskey: (id) => q.deletePasskey.run(id).changes > 0,
  };
}
