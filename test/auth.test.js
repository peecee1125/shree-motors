import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../src/auth.js';
import { parseCookies } from '../src/cookies.js';

const config = { sessionSecret: 'secret', password: 'correct-horse', sessionDays: 30 };

function loginCookie(auth, cfg = config) {
  const res = { cookies: [], append(_, v) { this.cookies.push(v); } };
  auth.login({ secure: true }, res);
  assert.match(res.cookies[0], /HttpOnly; SameSite=Lax; Max-Age=2592000; Secure/);
  return res.cookies[0].split(';')[0];
}
const reqWith = (cookie) => ({ headers: { cookie } });

test('parseCookies reads multiple and encoded cookies', () => {
  assert.deepEqual(parseCookies('a=1; b=x%20y; bad'), { a: '1', b: 'x y' });
  assert.deepEqual(parseCookies(undefined), {});
  assert.deepEqual(parseCookies('a=%%%; b=%41'), { a: '%%%', b: 'A' });
});

test('a session cookie is valid until it expires', () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T00:00:00Z') });
  try {
    const auth = createAuth(config);
    const cookie = loginCookie(auth);
    assert.ok(auth.isLoggedIn(reqWith(cookie)));
    mock.timers.tick(31 * 86400000);
    assert.ok(!auth.isLoggedIn(reqWith(cookie)));
  } finally {
    mock.timers.reset();
  }
});

test('tampered or foreign session cookies are rejected', () => {
  const auth = createAuth(config);
  const cookie = loginCookie(auth);
  const [name, token] = cookie.split('=');
  const [payload, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ exp: Date.now() + 1e12 })).toString('base64url');
  assert.ok(!auth.isLoggedIn(reqWith(`${name}=${forged}.${sig}`)));
  assert.ok(!auth.isLoggedIn(reqWith(`${name}=${payload}.x`)));
  assert.ok(!auth.isLoggedIn(reqWith(`${name}=garbage`)));
  assert.ok(!auth.isLoggedIn(reqWith('')));

  // Changing the password signs everyone out.
  const other = createAuth({ ...config, password: 'new-password-1' });
  assert.ok(!other.isLoggedIn(reqWith(cookie)));
});

test('an address is locked out after 10 wrong passwords, until 15 minutes pass', () => {
  mock.timers.enable({ apis: ['Date'], now: 0 });
  try {
    const auth = createAuth(config);
    for (let i = 0; i < 10; i++) assert.ok(!auth.checkPassword('1.1.1.1', 'wrong'));
    assert.ok(auth.isLockedOut('1.1.1.1'));
    assert.ok(!auth.isLockedOut('2.2.2.2'));
    mock.timers.tick(15 * 60 * 1000 + 1);
    assert.ok(!auth.isLockedOut('1.1.1.1'));
  } finally {
    mock.timers.reset();
  }
});

test('a correct password clears that address’s failures', () => {
  const auth = createAuth(config);
  for (let i = 0; i < 9; i++) auth.checkPassword('1.1.1.1', 'wrong');
  assert.ok(auth.checkPassword('1.1.1.1', 'correct-horse'));
  auth.checkPassword('1.1.1.1', 'wrong');
  assert.ok(!auth.isLockedOut('1.1.1.1'));
});

test('many failures spread across addresses lock everyone out', () => {
  const auth = createAuth(config);
  for (let i = 0; i < 100; i++) auth.checkPassword(`10.0.0.${i}`, 'wrong');
  assert.ok(auth.isLockedOut('192.168.1.5'));
});

test('checkPassword handles missing input', () => {
  const auth = createAuth(config);
  assert.ok(!auth.checkPassword('1.1.1.1', undefined));
  assert.ok(!auth.checkPassword('1.1.1.1', ''));
});

function cookieFor(auth, opts) {
  const res = { cookies: [], append(_, v) { this.cookies.push(v); } };
  auth.login({ secure: false }, res, opts);
  return res.cookies[0].split(';')[0];
}
const forge = (data, sig = 'x') => `sm_session=${Buffer.from(JSON.stringify(data)).toString('base64url')}.${sig}`;

test('passkey sessions last only while the passkey exists', () => {
  const live = new Set([7]);
  const auth = createAuth(config, { passkeyExists: (id) => live.has(id) });
  const cookie = cookieFor(auth, { pk: 7 });
  assert.deepEqual(auth.session(reqWith(cookie)), { pk: 7 });
  assert.deepEqual(auth.session(reqWith(cookieFor(auth))), {});
  live.delete(7);
  assert.equal(auth.session(reqWith(cookie)), null);
  assert.ok(!auth.isLoggedIn(reqWith(cookie)));
});

test('passkey sessions survive a password change; password sessions do not', () => {
  const opts = { passkeyExists: () => true };
  const before = createAuth(config, opts);
  const pkCookie = cookieFor(before, { pk: 3 });
  const pwCookie = cookieFor(before);
  const after = createAuth({ ...config, password: 'new-password-1' }, opts);
  assert.deepEqual(after.session(reqWith(pkCookie)), { pk: 3 });
  assert.equal(after.session(reqWith(pwCookie)), null);
  // A new session secret signs out everyone.
  assert.equal(createAuth({ ...config, sessionSecret: 'other' }, opts).session(reqWith(pkCookie)), null);
});

test('a password session cannot be turned into a passkey session, or the reverse', () => {
  const auth = createAuth(config, { passkeyExists: () => true });
  const [, pwToken] = cookieFor(auth).split('=');
  const [, pkToken] = cookieFor(auth, { pk: 1 }).split('=');
  const [pwPayload, pwSig] = pwToken.split('.');
  const [pkPayload, pkSig] = pkToken.split('.');
  const exp = JSON.parse(Buffer.from(pwPayload, 'base64url')).exp;
  assert.equal(auth.session(reqWith(forge({ exp, pk: 1 }, pwSig))), null);
  assert.equal(auth.session(reqWith(`sm_session=${pkPayload}.${pwSig}`)), null);
  assert.equal(auth.session(reqWith(`sm_session=${pwPayload}.${pkSig}`)), null);
  assert.equal(auth.session(reqWith(`sm_session=${pwToken}.extra`)), null);
});

test('odd session contents are rejected without errors', () => {
  const auth = createAuth(config, { passkeyExists: () => true });
  for (const data of [null, 5, 'str', { exp: 'soon' }, { exp: Date.now() + 1e6, pk: 'x' }, { exp: Date.now() + 1e6, pk: 1.5 }]) {
    assert.equal(auth.session(reqWith(forge(data))), null, JSON.stringify(data));
  }
  assert.equal(auth.session(reqWith('sm_session=%%%')), null);
  assert.equal(auth.session(reqWith('sm_session=.')), null);
  // Same number of characters as a real signature, but more bytes.
  const [payload] = cookieFor(auth).split('=')[1].split('.');
  assert.equal(auth.session(reqWith(`sm_session=${payload}.${encodeURIComponent('é'.repeat(43))}`)), null);
});

test('recordFailure and clearFailures drive the same lockout as wrong passwords', () => {
  const auth = createAuth(config);
  for (let i = 0; i < 10; i++) auth.recordFailure('1.1.1.1');
  assert.ok(auth.isLockedOut('1.1.1.1'));
  auth.clearFailures('1.1.1.1');
  assert.ok(!auth.isLockedOut('1.1.1.1'));
});

test('sessions remember the device that signed in, and end when an admin signs that device out', () => {
  let signedOut = null;
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T10:00:00Z') });
  try {
    const auth = createAuth(config, { deviceFor: () => 5, signedOutAt: (d) => (d === 5 ? signedOut : null) });
    const cookie = cookieFor(auth);
    assert.deepEqual(auth.session(reqWith(cookie)), { d: 5 });

    mock.timers.tick(1000);
    signedOut = new Date().toISOString();
    assert.equal(auth.session(reqWith(cookie)), null, 'signed out after this session began');

    mock.timers.tick(1000);
    const fresh = cookieFor(auth);
    assert.deepEqual(auth.session(reqWith(fresh)), { d: 5 }, 'signing in again afterwards works');
  } finally {
    mock.timers.reset();
  }
});

test('a session without a device still works; a forged device id is refused', () => {
  const auth = createAuth(config, { signedOutAt: () => '2999-01-01T00:00:00.000Z' });
  assert.deepEqual(auth.session(reqWith(cookieFor(auth))), {});
  const exp = Date.now() + 60000;
  assert.equal(auth.session(reqWith(forge({ exp, d: '5' }))), null);
  assert.equal(auth.session(reqWith(forge({ exp, d: 1.5 }))), null);
});

test('a session from before devices were recorded ends when its browser\'s device is signed out', () => {
  let signedOut = null;
  const old = createAuth(config); // issues sessions without d, like the version before this one
  const cookie = cookieFor(old);
  const auth = createAuth(config, { currentDevice: () => 9, signedOutAt: (d) => (d === 9 ? signedOut : null) });
  assert.deepEqual(auth.session(reqWith(cookie)), {});
  signedOut = new Date().toISOString();
  assert.equal(auth.session(reqWith(cookie)), null);
});
