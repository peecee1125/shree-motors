import crypto from 'node:crypto';

const COOKIE = 'sm_session';
const MAX_FAILURES = 10;
// Across all addresses, so guessing from many IPs is also slowed down.
const MAX_GLOBAL_FAILURES = 100;
const LOCK_MS = 15 * 60 * 1000;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function createAuth(config) {
  // Including the password in the key signs everyone out when the password changes.
  const key = sha256(`${config.sessionSecret}:${config.password}`);
  const sign = (payload) => crypto.createHmac('sha256', key).update(payload).digest('base64url');
  const failures = new Map();
  let global = { count: 0, first: Date.now() };

  function prune(now = Date.now()) {
    for (const [ip, f] of failures) if (now - f.first > LOCK_MS) failures.delete(ip);
    if (now - global.first > LOCK_MS) global = { count: 0, first: now };
  }

  function issueToken() {
    const exp = Date.now() + config.sessionDays * 86400000;
    const payload = Buffer.from(JSON.stringify({ exp })).toString('base64url');
    return `${payload}.${sign(payload)}`;
  }

  function verifyToken(token) {
    if (!token || !token.includes('.')) return false;
    const [payload, sig] = token.split('.');
    const expected = sign(payload);
    if (sig.length !== expected.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
    try {
      return JSON.parse(Buffer.from(payload, 'base64url').toString()).exp > Date.now();
    } catch {
      return false;
    }
  }

  function cookieAttrs(req, maxAgeSec) {
    const attrs = [`Path=/`, `HttpOnly`, `SameSite=Lax`, `Max-Age=${maxAgeSec}`];
    if (req.secure) attrs.push('Secure');
    return attrs.join('; ');
  }

  return {
    isLoggedIn: (req) => verifyToken(parseCookies(req.headers.cookie)[COOKIE]),

    isLockedOut(ip) {
      prune();
      return global.count >= MAX_GLOBAL_FAILURES || (failures.get(ip)?.count ?? 0) >= MAX_FAILURES;
    },

    checkPassword(ip, attempt) {
      const ok = crypto.timingSafeEqual(sha256(String(attempt ?? '')), sha256(config.password));
      if (ok) {
        failures.delete(ip);
      } else {
        const f = failures.get(ip) || { count: 0, first: Date.now() };
        f.count += 1;
        failures.set(ip, f);
        global.count += 1;
      }
      return ok;
    },

    login(req, res) {
      res.append('Set-Cookie', `${COOKIE}=${issueToken()}; ${cookieAttrs(req, config.sessionDays * 86400)}`);
    },

    logout(req, res) {
      res.append('Set-Cookie', `${COOKIE}=; ${cookieAttrs(req, 0)}`);
    },
  };
}
