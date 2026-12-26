import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MIN_PASSWORD = 8;
const MIN_PASSWORD_PRODUCTION = 12;

// Folders can live on different NAS volumes: DATA_DIR holds the database, PHOTOS_DIR the bill photos,
// BACKUP_DIR the backups (ideally on a different disk).
export function resolvePaths(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR || './data');
  const photosDir = path.resolve(env.PHOTOS_DIR || path.join(dataDir, 'photos'));
  const backupDir = path.resolve(env.BACKUP_DIR || path.join(dataDir, 'backups'));
  return { dataDir, photosDir, backupDir, dbFile: path.join(dataDir, 'shree-motors.db') };
}

export function loadConfig(env = process.env) {
  const paths = resolvePaths(env);
  for (const dir of [paths.dataDir, paths.photosDir, paths.backupDir]) fs.mkdirSync(dir, { recursive: true });

  const password = env.APP_PASSWORD || '';
  const production = env.NODE_ENV === 'production';
  const minLength = production ? MIN_PASSWORD_PRODUCTION : MIN_PASSWORD;
  if (password.length < minLength) {
    throw new Error(`APP_PASSWORD must be set and at least ${minLength} characters long.`);
  }
  if (!production && password.length < MIN_PASSWORD_PRODUCTION) {
    console.warn(`Warning: APP_PASSWORD is short. Use ${MIN_PASSWORD_PRODUCTION}+ characters before opening the app to the internet.`);
  }

  let sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret) {
    const secretFile = path.join(paths.dataDir, '.session-secret');
    if (!fs.existsSync(secretFile)) {
      fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    }
    sessionSecret = fs.readFileSync(secretFile, 'utf8').trim();
  }

  const backupHour = env.BACKUP_HOUR === 'off' ? null : Number(env.BACKUP_HOUR ?? 2);

  return {
    ...paths,
    port: Number(env.PORT) || 3000,
    password,
    sessionSecret,
    sessionDays: Number(env.SESSION_DAYS) || 30,
    timeZone: env.APP_TZ || 'Asia/Kolkata',
    defaultLang: env.DEFAULT_LANG === 'hi' ? 'hi' : 'en',
    trustProxy: env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal',
    maxPhotoMb: Number(env.MAX_PHOTO_MB) || 20,
    maxPhotosPerBill: Number(env.MAX_PHOTOS_PER_BILL) || 10,
    backupHour: Number.isInteger(backupHour) && backupHour >= 0 && backupHour <= 23 ? backupHour : null,
    backupKeep: Math.max(1, Number(env.BACKUP_KEEP) || 30),
  };
}
