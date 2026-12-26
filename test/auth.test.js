import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createAuth, parseCookies } from '../src/auth.js';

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
