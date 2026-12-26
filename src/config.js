import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function loadConfig(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR || './data');
  const photosDir = path.resolve(env.PHOTOS_DIR || path.join(dataDir, 'photos'));
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(photosDir, { recursive: true });

  const password = env.APP_PASSWORD || '';
  if (password.length < 8) {
    throw new Error('APP_PASSWORD must be set and at least 8 characters long.');
  }

  let sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret) {
    const secretFile = path.join(dataDir, '.session-secret');
    if (!fs.existsSync(secretFile)) {
      fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    }
    sessionSecret = fs.readFileSync(secretFile, 'utf8').trim();
  }

  return {
    port: Number(env.PORT) || 3000,
    dataDir,
    photosDir,
    dbFile: path.join(dataDir, 'shree-motors.db'),
    password,
    sessionSecret,
    sessionDays: Number(env.SESSION_DAYS) || 30,
    timeZone: env.APP_TZ || 'Asia/Kolkata',
    defaultLang: env.DEFAULT_LANG === 'hi' ? 'hi' : 'en',
    trustProxy: env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal',
    maxPhotoMb: Number(env.MAX_PHOTO_MB) || 20,
    maxPhotosPerBill: Number(env.MAX_PHOTOS_PER_BILL) || 10,
  };
}
