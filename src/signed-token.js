// Signed cookie values: base64url(JSON).HMAC-SHA256. Signed, not encrypted: never put secrets in them.
import crypto from 'node:crypto';

const mac = (key, payload) => crypto.createHmac('sha256', key).update(payload).digest('base64url');

export function seal(key, data) {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${payload}.${mac(key, payload)}`;
}

// The data if `token` is well formed and signed with `key`, otherwise null. `key` may be a function of the data,
// for tokens whose signing key depends on what they contain.
export function unseal(token, key) {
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
  const expected = Buffer.from(mac(typeof key === 'function' ? key(data) : key, payload));
  const given = Buffer.from(sig);
  // Compared as bytes: a forged signature can have the right number of characters but not of bytes.
  return given.length === expected.length && crypto.timingSafeEqual(given, expected) ? data : null;
}
