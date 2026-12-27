// Backups live in BACKUP_DIR:
//   snapshots/shree-motors-YYYYMMDD-HHMMSS-<kind>.db  consistent copies of the database
//   photos/...                                         mirror of PHOTOS_DIR (photos are never changed, so only new ones are copied)
// Run as a script for list / create / verify / restore (see README).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { openDb, createRepo } from './db.js';

const SNAPSHOT_RE = /^shree-motors-(\d{8})-(\d{6})-([a-z-]+)\.db$/;
const HEARTBEAT = '.server-heartbeat';
const HEARTBEAT_FRESH_MS = 90 * 1000;
// Safety copies taken before a restore or a database upgrade. Each kind keeps its own few, so a run of them
// (e.g. an upgrade that fails and the container restarting) can never push out the regular backups.
const SAFETY_KINDS = ['before-restore', 'before-upgrade'];
const KEEP_SAFETY = 5;

const snapshotsDir = (config) => path.join(config.backupDir, 'snapshots');
const photoMirror = (config) => path.join(config.backupDir, 'photos');

function stamp(timeZone, date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`;
}

function* walk(dir, base = dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full, base);
    else if (entry.isFile()) yield path.relative(base, full);
  }
}

// Copies files that are missing (or a different size) in `to`. Never deletes anything.
function mirror(from, to) {
  let copied = 0;
  let bytes = 0;
  for (const rel of walk(from)) {
    const src = path.join(from, rel);
    const dest = path.join(to, rel);
    const size = fs.statSync(src).size;
    if (fs.existsSync(dest) && fs.statSync(dest).size === size) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, `${dest}.partial`);
    fs.renameSync(`${dest}.partial`, dest);
    copied += 1;
    bytes += size;
  }
  return { copied, bytes };
}

export function listBackups(config) {
  const dir = snapshotsDir(config);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .map((name) => {
      const m = SNAPSHOT_RE.exec(name);
      if (!m) return null;
      const { size } = fs.statSync(path.join(dir, name));
      const [d, t] = [m[1], m[2]];
      return {
        name,
        kind: m[3],
        size,
        takenAt: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)} ${t.slice(0, 2)}:${t.slice(2, 4)}`,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.name.localeCompare(a.name));
}

function prune(config) {
  const all = listBackups(config);
  const regular = all.filter((b) => !SAFETY_KINDS.includes(b.kind));
  const remove = [
    ...regular.slice(config.backupKeep),
    ...SAFETY_KINDS.flatMap((kind) => all.filter((b) => b.kind === kind).slice(KEEP_SAFETY)),
  ];
  for (const b of remove) fs.rmSync(path.join(snapshotsDir(config), b.name), { force: true });
  return remove.length;
}

// `db` is the app's open connection when called from the server; otherwise the file is opened here.
export function createBackup(config, { kind = 'manual', db } = {}) {
  if (!/^[a-z-]+$/.test(kind)) throw new Error(`Bad backup kind: ${kind}`);
  const dir = snapshotsDir(config);
  fs.mkdirSync(dir, { recursive: true });
  const name = `shree-motors-${stamp(config.timeZone)}-${kind}.db`;
  const target = path.join(dir, name);
  if (fs.existsSync(target)) throw new Error(`Backup ${name} already exists`);

  const conn = db ?? new DatabaseSync(config.dbFile, { readOnly: true });
  // Written under another name first, so a backup cut short (e.g. the app stopping) never looks complete.
  const partial = `${target}.partial`;
  let photos;
  try {
    fs.rmSync(partial, { force: true });
    conn.prepare('VACUUM INTO ?').run(partial);
    // Snapshot first so uploads committed during the mirror cannot introduce uncopied references.
    photos = mirror(config.photosDir, photoMirror(config));
    const missing = photoPathsIn(partial).filter((p) => !fs.existsSync(path.join(photoMirror(config), p)));
    if (missing.length) throw new Error(`Backup is incomplete: ${missing.length} missing photo files`);
    fs.renameSync(partial, target);
  } finally {
    if (!db) conn.close();
    fs.rmSync(partial, { force: true });
  }
  const pruned = prune(config);
  return { name, photosCopied: photos.copied, photoBytes: photos.bytes, pruned };
}

function photoPathsIn(dbFile) {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const hasThumbs = db.prepare('PRAGMA table_info(photos)').all().some((c) => c.name === 'thumb_path');
    return db.prepare(`SELECT file_path${hasThumbs ? ', thumb_path' : ''} FROM photos`).all()
      .flatMap((r) => [r.file_path, r.thumb_path]).filter(Boolean);
  } finally {
    db.close();
  }
}

function checkSnapshot(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const { integrity_check: result } = db.prepare('PRAGMA integrity_check').get();
    if (result !== 'ok') throw new Error(`Backup is damaged: ${result}`);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
    if (!tables.includes('bills') || !tables.includes('photos')) throw new Error('Not a Shree Motors backup');
    return db.prepare('SELECT COUNT(*) AS n FROM bills WHERE deleted_at IS NULL').get().n;
  } finally {
    db.close();
  }
}

// Checks a backup is readable and that every photo it refers to is in the backup's photo folder.
export function verifyBackup(config, name = 'latest') {
  const snap = resolveSnapshot(config, name);
  const file = path.join(snapshotsDir(config), snap.name);
  const bills = checkSnapshot(file);
  const missing = photoPathsIn(file).filter((p) => !fs.existsSync(path.join(photoMirror(config), p)));
  return { name: snap.name, bills, missingPhotos: missing };
}

function resolveSnapshot(config, name) {
  const all = listBackups(config);
  const snap = name === 'latest' ? all.find((b) => !SAFETY_KINDS.includes(b.kind)) : all.find((b) => b.name === name);
  if (!snap) throw new Error(name === 'latest' ? 'No backups found' : `Backup not found: ${name}`);
  return snap;
}

export function touchHeartbeat(config) {
  fs.writeFileSync(path.join(config.dataDir, HEARTBEAT), String(Date.now()));
}

export function clearHeartbeat(config) {
  fs.rmSync(path.join(config.dataDir, HEARTBEAT), { force: true });
}

function serverLooksRunning(config) {
  try {
    const at = Number(fs.readFileSync(path.join(config.dataDir, HEARTBEAT), 'utf8'));
    return Date.now() - at < HEARTBEAT_FRESH_MS;
  } catch {
    return false;
  }
}

// Replaces the live database with a backup and copies back any photos it needs.
// The current database is saved first as a "before-restore" backup, so a restore can be undone.
export function restoreBackup(config, name = 'latest', { force = false, db, beforeReplace } = {}) {
  if (!force && serverLooksRunning(config)) {
    throw new Error('The app seems to be running. Stop it first (docker compose stop), or pass --force.');
  }
  const snap = resolveSnapshot(config, name);
  const source = path.join(snapshotsDir(config), snap.name);
  checkSnapshot(source);
  // Copied aside first: the safety backup below prunes old safety copies, which may include the one being restored.
  const tmp = `${config.dbFile}.restoring`;
  let safety = null;
  let photos;
  let bills;
  try {
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(tmp + ext, { force: true });
    fs.copyFileSync(source, tmp);
    const candidate = openDb(tmp, { timeZone: config.timeZone });
    try {
      createRepo(candidate);
      const broken = candidate.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`Backup has ${broken.length} broken links`);
      candidate.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      candidate.close();
    }
    bills = checkSnapshot(tmp);
    const missing = photoPathsIn(tmp).filter((p) =>
      !fs.existsSync(path.join(photoMirror(config), p)) && !fs.existsSync(path.join(config.photosDir, p)));
    if (missing.length) throw new Error(`Backup is incomplete: ${missing.length} missing photo files`);
    photos = mirror(photoMirror(config), config.photosDir);
    if (photoPathsIn(tmp).some((p) => !fs.existsSync(path.join(config.photosDir, p)))) {
      throw new Error('Backup is incomplete: missing photo files');
    }
    if (fs.existsSync(config.dbFile)) safety = createBackup(config, { kind: 'before-restore', db }).name;
    beforeReplace?.();
    for (const ext of ['-wal', '-shm']) fs.rmSync(config.dbFile + ext, { force: true });
    fs.renameSync(tmp, config.dbFile);
  } finally {
    fs.rmSync(tmp, { force: true });
    for (const ext of ['-wal', '-shm']) fs.rmSync(tmp + ext, { force: true });
  }

  return { restored: snap.name, bills, photosCopied: photos.copied, safetyBackup: safety, missingPhotos: [] };
}

let running = null;
export const isBackupRunning = () => running !== null;

// Same as createBackup, on a separate thread so the app keeps answering while photos are copied.
// Only one backup runs at a time; asking again while one is running waits for that one.
export function backupInBackground(config, kind = 'manual') {
  if (running) return running;
  const { photosDir, backupDir, dbFile, timeZone, backupKeep } = config;
  running = new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./backup-worker.js', import.meta.url), {
      workerData: { config: { photosDir, backupDir, dbFile, timeZone, backupKeep }, kind },
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`Backup stopped unexpectedly (exit code ${code})`)));
  }).finally(() => {
    running = null;
  });
  return running;
}

// Takes the day's automatic backup if it's due (at or after `backupHour`, workshop time) and not done yet.
export async function backupIfDue(config, log = console, run = backupInBackground) {
  const now = stamp(config.timeZone);
  if (Number(now.slice(9, 11)) < config.backupHour) return null;
  if (listBackups(config).some((b) => b.kind === 'auto' && b.name.includes(`-${now.slice(0, 8)}-`))) return null;
  const r = await run(config, 'auto');
  log.log(`Automatic backup ${r.name} (${r.photosCopied} new photos)`);
  return r;
}

// Checks every minute (and marks the app as running for `backup restore`); returns a function that stops it.
export function startBackupSchedule(config, log = console) {
  if (config.backupHour === null) return () => {};
  let busy = false;
  const tick = async () => {
    try {
      touchHeartbeat(config);
    } catch (err) {
      log.error('Cannot write the heartbeat file', err);
    }
    if (busy) return;
    busy = true;
    try {
      await backupIfDue(config, log);
    } catch (err) {
      log.error('Automatic backup failed', err);
    } finally {
      busy = false;
    }
  };
  tick();
  const timer = setInterval(tick, 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}

const fmtBytes = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1e3)} KB`);

async function cli(argv) {
  const { resolvePaths } = await import('./config.js');
  const env = process.env;
  const config = {
    ...resolvePaths(env),
    timeZone: env.APP_TZ || 'Asia/Kolkata',
    backupKeep: Math.max(1, Number(env.BACKUP_KEEP) || 30),
  };
  const [cmd, arg = 'latest', ...flags] = argv;
  const force = flags.includes('--force') || arg === '--force';
  const target = arg === '--force' ? 'latest' : arg;

  switch (cmd) {
    case 'list': {
      const all = listBackups(config);
      if (!all.length) return console.log(`No backups in ${config.backupDir}`);
      for (const b of all) console.log(`${b.name}  ${b.takenAt}  ${b.kind}  ${fmtBytes(b.size)}`);
      return;
    }
    case 'create': {
      if (!fs.existsSync(config.dbFile)) throw new Error(`No database at ${config.dbFile}`);
      const r = createBackup(config, { kind: 'manual' });
      return console.log(`Created ${r.name}. Copied ${r.photosCopied} new photo files (${fmtBytes(r.photoBytes)}).`);
    }
    case 'verify': {
      const r = verifyBackup(config, target);
      console.log(`${r.name}: ${r.bills} bills, ${r.missingPhotos.length} missing photo files`);
      r.missingPhotos.slice(0, 20).forEach((p) => console.log(`  missing: ${p}`));
      if (r.missingPhotos.length) process.exitCode = 1;
      return;
    }
    case 'restore': {
      const r = restoreBackup(config, target, { force });
      console.log(`Restored ${r.restored} (${r.bills} bills). Copied back ${r.photosCopied} photo files.`);
      if (r.safetyBackup) console.log(`The previous database was saved as ${r.safetyBackup}.`);
      if (r.missingPhotos.length) console.log(`Warning: ${r.missingPhotos.length} photo files are still missing.`);
      return;
    }
    default:
      console.log('Usage: node src/backup.js list | create | verify [name|latest] | restore [name|latest] [--force]');
      process.exitCode = cmd ? 1 : 0;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  cli(process.argv.slice(2)).catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  });
}
