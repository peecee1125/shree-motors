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

  // Optional second password for the Admin pages (backups, restore, reports, devices). Admin is off without it.
  const adminPassword = env.ADMIN_PASSWORD || null;
  if (adminPassword && adminPassword.length < MIN_PASSWORD_PRODUCTION) {
    throw new Error(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD_PRODUCTION} characters long.`);
  }
  if (adminPassword && adminPassword === password) {
    throw new Error('ADMIN_PASSWORD must be different from APP_PASSWORD.');
  }

  let sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret) {
    const secretFile = path.join(paths.dataDir, '.session-secret');
    if (!fs.existsSync(secretFile)) {
      fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    }
    sessionSecret = fs.readFileSync(secretFile, 'utf8').trim();
  }

  // The address people open the app at, e.g. https://cars.example.com. Passkeys are tied to it.
  // When not set, it is taken from each request (fine for local testing).
  let publicUrl = null;
  if (env.PUBLIC_URL) {
    let url;
    try {
      url = new URL(env.PUBLIC_URL);
    } catch {}
    if (!url || !['http:', 'https:'].includes(url.protocol)) {
      throw new Error('PUBLIC_URL must be a full address like https://cars.example.com');
    }
    publicUrl = url.origin;
  }

  const backupHour = env.BACKUP_HOUR === 'off' ? null : Number(env.BACKUP_HOUR ?? 2);

  return {
    ...paths,
    port: Number(env.PORT) || 3000,
    password,
    adminPassword,
    sessionSecret,
    publicUrl,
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
