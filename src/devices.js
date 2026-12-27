import crypto from 'node:crypto';
import { parseCookies } from './auth.js';

// Each browser gets a random id in a long-lived cookie; only its hash is stored. It says which phone made a
// change, not who is signed in (sign-in is still the session cookie).
const COOKIE = 'sm_dev';
const MAX_AGE_SEC = 400 * 86400; // the longest browsers keep a cookie
const SEEN_EVERY_MS = 3600 * 1000;
const TOKEN_RE = /^[\w-]{43}$/;

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

// "iPhone · Safari", "Android · Chrome", ... A starting name that can be renamed later.
export function deviceLabel(ua = '') {
  const device = [
    [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Macintosh|Mac OS X/, 'Mac'],
    [/Windows/, 'Windows'], [/Linux/, 'Linux'],
  ].find(([re]) => re.test(ua))?.[1] ?? 'Unknown device';
  const browser = [
    [/EdgA?\//, 'Edge'], [/Firefox\/|FxiOS/, 'Firefox'], [/Chrome\/|CriOS/, 'Chrome'], [/Safari\//, 'Safari'],
  ].find(([re]) => re.test(ua))?.[1];
  return browser ? `${device} · ${browser}` : device;
}

export function createDevices(repo, { now = Date.now } = {}) {
  const setCookie = (req, res, token) => {
    const attrs = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${MAX_AGE_SEC}`];
    if (req.secure) attrs.push('Secure');
    res.append('Set-Cookie', attrs.join('; '));
  };

  const known = (req) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    return TOKEN_RE.test(token ?? '') ? { token, row: repo.deviceByToken(hash(token)) } : { token, row: null };
  };

  // Returns this browser's device id, registering it on first sight. identify.lookup(req) only looks.
  function identify(req, res) {
    const { token, row } = known(req);
    if (row) {
      // At most one write an hour, which also keeps the cookie from expiring on phones in use.
      if (now() - Date.parse(row.last_seen_at) > SEEN_EVERY_MS) {
        repo.deviceSeen(row.id);
        setCookie(req, res, token);
      }
      return row.id;
    }
    const fresh = crypto.randomBytes(32).toString('base64url');
    const ua = String(req.headers['user-agent'] ?? '').slice(0, 300);
    const id = repo.addDevice(hash(fresh), deviceLabel(ua), ua || null);
    setCookie(req, res, fresh);
    return id;
  }
  identify.lookup = (req) => known(req).row?.id ?? null;
  return identify;
}
