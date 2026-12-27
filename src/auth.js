import crypto from 'node:crypto';

const COOKIE = 'sm_session';
const MAX_FAILURES = 10;
// Across all addresses, so guessing from many IPs is also slowed down.
const MAX_GLOBAL_FAILURES = 100;
const LOCK_MS = 15 * 60 * 1000;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();
const sessionToken = (req) => parseCookies(req.headers.cookie)[COOKIE] ?? '';

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const value = part.slice(i + 1).trim();
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(value);
    } catch {
      out[part.slice(0, i).trim()] = value;
    }
  }
  return out;
}

/**
 * Sessions are signed cookies: base64url(JSON {exp, iat, d?, pk?}).HMAC.
 * - Password sessions are signed with a key that includes the password, so changing the password signs them out.
 * - Passkey sessions (pk = passkeys.id) use a key without the password, and stay valid only while that
 *   passkey exists, so removing a phone's passkey signs that phone out right away.
 * - d is the device that signed in (devices.id). Signing a device out in Admin ends its sessions issued before then.
 *
 * deviceFor(req, res) returns the device id for a request (registering it if new); currentDevice(req) only looks it up;
 * signedOutAt(d) is when that device was signed out (ISO) or null. Sessions from before devices were recorded have no
 * d: they are checked against the browser's own device instead.
 */
export function createAuth(config, {
  passkeyExists = () => false, deviceFor = () => null, currentDevice = () => null, signedOutAt = () => null,
} = {}) {
  const passwordKey = sha256(`${config.sessionSecret}:${config.password}`);
  const passkeyKey = sha256(`${config.sessionSecret}:passkey`);
  const sign = (key, payload) => crypto.createHmac('sha256', key).update(payload).digest('base64url');
  const failures = new Map();
  let global = { count: 0, first: Date.now() };

  function prune(now = Date.now()) {
    for (const [ip, f] of failures) if (now - f.first > LOCK_MS) failures.delete(ip);
    if (now - global.first > LOCK_MS) global = { count: 0, first: now };
  }

  function issueToken(pk, d) {
    const now = Date.now();
    const data = { exp: now + config.sessionDays * 86400000, iat: now };
    if (d) data.d = d;
    if (pk) data.pk = pk;
    const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
    return `${payload}.${sign(pk ? passkeyKey : passwordKey, payload)}`;
  }

  function verifyToken(token, req) {
    if (typeof token !== 'string') return null;
    const [payload, sig, extra] = token.split('.');
    if (!payload || !sig || extra !== undefined) return null;
    let data;
    try {
      data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    } catch {
      return null;
    }
    if (!data || typeof data !== 'object') return null;
    const { pk, d } = data;
    if (pk !== undefined && !Number.isSafeInteger(pk)) return null;
    if (d !== undefined && !Number.isSafeInteger(d)) return null;
    const expected = sign(pk ? passkeyKey : passwordKey, payload);
    if (Buffer.byteLength(sig) !== Buffer.byteLength(expected)
      || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    if (!(data.exp > Date.now())) return null;
    if (pk && !passkeyExists(pk)) return null;
    const device = d ?? currentDevice(req);
    if (device) {
      const out = signedOutAt(device);
      if (out && Date.parse(out) >= (Number(data.iat) || 0)) return null;
    }
    return { ...(pk && { pk }), ...(d && { d }) };
  }

  function cookieAttrs(req, maxAgeSec) {
    const attrs = [`Path=/`, `HttpOnly`, `SameSite=Lax`, `Max-Age=${maxAgeSec}`];
    if (req.secure) attrs.push('Secure');
    return attrs.join('; ');
  }

  function recordFailure(ip) {
    const f = failures.get(ip) || { count: 0, first: Date.now() };
    f.count += 1;
    failures.set(ip, f);
    global.count += 1;
  }

  return {
    sessionToken,
    /** The signed-in session ({d?} for password, {d?, pk} for passkey), or null. */
    session: (req) => verifyToken(sessionToken(req), req),
    isLoggedIn: (req) => verifyToken(sessionToken(req), req) !== null,

    isLockedOut(ip) {
      prune();
      return global.count >= MAX_GLOBAL_FAILURES || (failures.get(ip)?.count ?? 0) >= MAX_FAILURES;
    },

    recordFailure,
    clearFailures: (ip) => failures.delete(ip),

    checkPassword(ip, attempt) {
      const ok = crypto.timingSafeEqual(sha256(String(attempt ?? '')), sha256(config.password));
      if (ok) failures.delete(ip);
      else recordFailure(ip);
      return ok;
    },

    login(req, res, { pk } = {}) {
      const d = deviceFor(req, res);
      const token = issueToken(pk, d);
      res.append('Set-Cookie', `${COOKIE}=${token}; ${cookieAttrs(req, config.sessionDays * 86400)}`);
      return token;
    },

    logout(req, res) {
      res.append('Set-Cookie', `${COOKIE}=; ${cookieAttrs(req, 0)}`);
    },
  };
}
