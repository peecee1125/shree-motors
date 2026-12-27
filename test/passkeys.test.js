import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { createChallengeStore, cleanLabel, relyingParty } from '../src/passkeys.js';
import { createAuthenticator, FLAGS } from './support/authenticator.js';

const PASSWORD = 'correct-horse';
const ADMIN_PASSWORD = 'admin-password-123';

// A fresh app for each test, so failed attempts in one test can't lock out another.
async function startServer(t, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-passkey-'));
  const app = createApp(loadConfig({ DATA_DIR: dir, APP_PASSWORD: PASSWORD, ADMIN_PASSWORD, ...env }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => {
    server.close();
    app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { app, base, origin: base, phone: () => createPhone(base) };
}

// One browser: keeps its own cookies, like a separate phone.
function createPhone(base) {
  const jar = new Map();
  const phone = {
    jar,
    async req(p, { json, headers, ...opts } = {}) {
      const res = await fetch(base + p, {
        redirect: 'manual',
        ...opts,
        ...(json !== undefined && { method: 'POST', body: JSON.stringify(json) }),
        headers: {
          cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
          ...(json !== undefined && { 'content-type': 'application/json' }),
          ...headers,
        },
      });
      for (const c of res.headers.getSetCookie()) {
        const [pair, ...attrs] = c.split(';');
        const [k, v] = pair.split('=');
        if (v === '' || attrs.some((a) => a.trim() === 'Max-Age=0')) jar.delete(k);
        else jar.set(k, v);
      }
      return res;
    },
    async post(p, json = {}) {
      const res = await phone.req(p, { json });
      return { status: res.status, body: await res.json().catch(() => null), res };
    },
    async login() {
      const res = await phone.req('/login', { method: 'POST', body: new URLSearchParams({ password: PASSWORD }) });
      assert.equal(res.status, 303);
    },
    // Passkeys are added in Admin, which needs the admin password on top of signing in.
    async admin() {
      const res = await phone.req('/admin/login', { method: 'POST', body: new URLSearchParams({ password: ADMIN_PASSWORD }) });
      assert.equal(res.status, 303);
    },
    async isSignedIn() {
      return (await phone.req('/')).status === 200;
    },
    async page(p) {
      return (await phone.req(p)).text();
    },
  };
  return phone;
}

async function addPasskey(phone, origin, key, { label = 'Workshop iPhone', ...regOpts } = {}) {
  if (!phone.jar.has('sm_admin')) await phone.admin();
  const opts = await phone.post('/admin/passkeys/options', { label });
  assert.equal(opts.status, 200, JSON.stringify(opts.body));
  const result = await phone.post('/admin/passkeys', key.register(opts.body, origin, regOpts));
  return { opts: opts.body, result };
}

async function passkeyLogin(phone, origin, key, assertOpts = {}) {
  const opts = await phone.post('/passkey/login/options');
  assert.equal(opts.status, 200);
  return { opts: opts.body, ...(await phone.post('/passkey/login', key.assert(opts.body, origin, assertOpts))) };
}

const passkeyRows = (app) => app.db.prepare('SELECT * FROM passkeys ORDER BY id').all();

test('managing passkeys needs sign-in and the admin password, but passkey sign-in itself does not', async (t) => {
  const { phone } = await startServer(t);
  const p = phone();
  assert.equal((await p.req('/admin/passkeys')).headers.get('location'), '/login');
  assert.equal((await p.req('/admin/passkeys/1/remove')).headers.get('location'), '/login');
  assert.equal((await p.post('/admin/passkeys/options', {})).status, 401);
  assert.equal((await p.post('/admin/passkeys', {})).status, 401);
  assert.equal((await p.req('/admin/passkeys/1/remove', { method: 'POST' })).status, 401);
  assert.equal((await p.post('/passkey/login/options')).status, 200);
  p.jar.delete('sm_wa');

  await p.login();
  assert.equal((await p.req('/passkeys')).headers.get('location'), '/admin/passkeys', 'old address still leads there');
  assert.equal((await p.req('/admin/passkeys')).headers.get('location'), '/admin');
  assert.equal((await p.post('/admin/passkeys/options', {})).status, 403);
  assert.equal((await p.post('/admin/passkeys', {})).status, 403);
  assert.equal((await p.req('/admin/passkeys/1/remove', { method: 'POST' })).status, 403);
  assert.ok(!p.jar.has('sm_wa'), 'no challenge without admin');
});

test('the login page offers passkeys through its script, and the backup page links to them', async (t) => {
  const { phone } = await startServer(t);
  const p = phone();
  const login = await p.page('/login');
  assert.match(login, /<div id="passkey-box" class="stack" hidden>/);
  assert.match(login, /<button type="button" id="passkey-alt" class="btn secondary" hidden>/);
  assert.match(login, /src="\/static\/passkey\.js\?v=/);
  const strings = JSON.parse(login.match(/<script id="passkey-i18n" type="application\/json">(.*?)<\/script>/)[1]);
  assert.equal(strings.err_passkey_unknown, 'This phone’s passkey was removed. Sign in with the password.');
  await p.login();
  assert.match(await p.page('/backup'), /href="\/admin">Open admin</);
  await p.admin();
  const page = await p.page('/admin/passkeys');
  assert.match(page, /No passkeys yet\./);
  // Shown until the script finds the phone can make passkeys.
  assert.match(page, /<p id="passkey-unsupported" class="notice">/);
  assert.match(page, /<form id="passkey-add" class="stack" hidden>/);
});

test('adding a passkey in Admin saves it and ties this phone to it', async (t) => {
  const { app, phone, origin } = await startServer(t);
  const p = phone();
  await p.login();

  const key = createAuthenticator();
  const { opts, result } = await addPasskey(p, origin, key);
  assert.equal(opts.rp.id, '127.0.0.1');
  assert.equal(opts.rp.name, 'Shree Motors');
  assert.equal(opts.user.name, 'Workshop iPhone');
  assert.equal(opts.attestation, 'none');
  assert.deepEqual(opts.authenticatorSelection, { residentKey: 'required', userVerification: 'required', requireResidentKey: true });
  assert.deepEqual(opts.excludeCredentials, []);
  assert.deepEqual([result.status, result.body], [200, { ok: true, next: '/admin/passkeys?done=passkey_added' }]);

  const [row] = passkeyRows(app);
  assert.equal(row.label, 'Workshop iPhone');
  assert.equal(row.credential_id, key.creds[0].id.toString('base64url'));
  assert.deepEqual(JSON.parse(row.transports), ['internal', 'hybrid']);
  assert.equal(row.last_used_at, null);
  const devices = app.db.prepare('SELECT id FROM devices').all();
  assert.equal(devices.length, 1);
  assert.equal(row.device_id, devices[0].id, 'linked to the phone that added it');

  const session = JSON.parse(Buffer.from(p.jar.get('sm_session').split('.')[0], 'base64url'));
  assert.equal(session.pk, row.id);
  const page = await p.page('/admin/passkeys?done=passkey_added');
  assert.match(page, /Passkey added ✔/);
  assert.match(page, /<strong>Workshop iPhone<\/strong> <span class="badge">This phone<\/span>/);
  assert.match(page, /not used yet/);
});

test('a phone signs in with its passkey, and the passkey is marked as used', async (t) => {
  const { app, phone, origin } = await startServer(t);
  const admin = phone();
  await admin.login();
  const key = createAuthenticator();
  await addPasskey(admin, origin, key);

  const p = phone();
  assert.ok(!(await p.isSignedIn()));
  const { opts, status, body, res } = await passkeyLogin(p, origin, key, { counter: 7 });
  assert.equal(opts.rpId, '127.0.0.1');
  assert.equal(opts.userVerification, 'required');
  assert.ok(!opts.allowCredentials?.length);
  assert.deepEqual([status, body], [200, { ok: true, next: '/' }]);
  assert.match(res.headers.get('set-cookie'), /sm_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000/);
  assert.ok(await p.isSignedIn());
  assert.ok(!p.jar.has('sm_wa'), 'challenge cookie is cleared');

  const [row] = passkeyRows(app);
  assert.equal(row.counter, 7);
  assert.ok(row.last_used_at);
  assert.match(await admin.page('/admin/passkeys'), /last used \d\d\/\d\d\/\d{4}/);
});

test('bad passkey answers are refused and nobody is signed in', async (t) => {
  const { phone, origin } = await startServer(t);
  const admin = phone();
  await admin.login();
  const key = createAuthenticator();
  await addPasskey(admin, origin, key);
  const otherKey = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;

  const cases = {
    'another website': { origin: 'https://evil.example' },
    'another RP ID': { rpId: 'evil.example' },
    'a registration answer': { type: 'webauthn.create' },
    'a made-up challenge': { challenge: crypto.randomBytes(32).toString('base64url') },
    'no fingerprint / Face ID check': { flags: FLAGS.UP },
    'the wrong key': { signWith: otherKey },
  };
  for (const [name, bad] of Object.entries(cases)) {
    const p = phone();
    const { origin: o = origin, ...opts } = bad;
    const r = await passkeyLogin(p, o, key, opts);
    assert.deepEqual([r.status, r.body], [400, { error: 'passkey' }], name);
    assert.ok(!(await p.isSignedIn()), name);
  }
  // A real answer still works afterwards.
  assert.equal((await passkeyLogin(phone(), origin, key)).status, 200);
});

test('a challenge works only once and only for what it was made for', async (t) => {
  const { phone, origin } = await startServer(t);
  const admin = phone();
  await admin.login();
  const key = createAuthenticator();
  await addPasskey(admin, origin, key);

  // Replaying a used challenge cookie with a fresh signature.
  const p = phone();
  const opts = (await p.post('/passkey/login/options')).body;
  const cookie = p.jar.get('sm_wa');
  assert.equal((await p.post('/passkey/login', key.assert(opts, origin))).status, 200);
  const replay = phone();
  replay.jar.set('sm_wa', cookie);
  assert.deepEqual((await replay.post('/passkey/login', key.assert(opts, origin))).body, { error: 'passkey' });

  // No options step at all.
  assert.deepEqual((await phone().post('/passkey/login', key.assert(opts, origin))).body, { error: 'passkey' });

  // A challenge made for adding a passkey can't be used to sign in, and the reverse.
  const regOpts = (await admin.post('/admin/passkeys/options', {})).body;
  const cross = await admin.post('/passkey/login', key.assert({ ...regOpts, rpId: regOpts.rp.id }, origin));
  assert.deepEqual(cross.body, { error: 'passkey' });
  await admin.post('/passkey/login/options');
  const cross2 = await admin.post('/admin/passkeys', createAuthenticator().register(regOpts, origin));
  assert.deepEqual([cross2.status, cross2.body], [400, { error: 'passkey_add' }]);
});

test('an unknown passkey is told apart so the phone can stop offering it', async (t) => {
  const { phone, origin } = await startServer(t);
  const stranger = createAuthenticator();
  stranger.register({ rp: { id: '127.0.0.1' }, user: { id: 'dXNlcg' }, challenge: 'x' }, origin);
  const r = await passkeyLogin(phone(), origin, stranger);
  assert.deepEqual([r.status, r.body], [400, { error: 'passkey_unknown' }]);
  assert.deepEqual((await phone().post('/passkey/login', { id: 123 })).body, { error: 'passkey' });
});

test('bad passkey attempts count towards the lockout, which also blocks passkey sign-in', async (t) => {
  const { phone, origin } = await startServer(t);
  const admin = phone();
  await admin.login();
  const key = createAuthenticator();
  await addPasskey(admin, origin, key);

  for (let i = 0; i < 10; i++) {
    assert.equal((await passkeyLogin(phone(), origin, key, { rpId: 'evil.example' })).status, 400);
  }
  const p = phone();
  assert.deepEqual([(await p.post('/passkey/login/options')).status], [429]);
  assert.deepEqual((await p.post('/passkey/login', key.assert({ challenge: 'x', rpId: '127.0.0.1' }, origin))).body, { error: 'locked' });
  const pw = await p.req('/login', { method: 'POST', body: new URLSearchParams({ password: PASSWORD }) });
  assert.equal(pw.status, 429);
  // The admin password is locked too, even the right one.
  const adm = await admin.req('/admin/login', { method: 'POST', body: new URLSearchParams({ password: ADMIN_PASSWORD }) });
  assert.equal(adm.status, 429);
});

test('a successful passkey sign-in clears earlier failures from that address', async (t) => {
  const { phone, origin } = await startServer(t);
  const admin = phone();
  await admin.login();
  const key = createAuthenticator();
  await addPasskey(admin, origin, key);
  for (let i = 0; i < 9; i++) await passkeyLogin(phone(), origin, key, { origin: 'https://evil.example' });
  assert.equal((await passkeyLogin(phone(), origin, key)).status, 200);
  await passkeyLogin(phone(), origin, key, { origin: 'https://evil.example' });
  assert.equal((await phone().post('/passkey/login/options')).status, 200);
});

test('bad registrations are refused and nothing is saved', async (t) => {
  const { app, phone, origin } = await startServer(t);
  const p = phone();
  await p.login();
  await p.admin();
  const cases = {
    'another website': [{}, 'https://evil.example'],
    'another RP ID': [{ rpId: 'evil.example' }],
    'a sign-in answer': [{ type: 'webauthn.get' }],
    'a made-up challenge': [{ challenge: crypto.randomBytes(32).toString('base64url') }],
    'no fingerprint / Face ID check': [{ flags: FLAGS.UP | FLAGS.AT }],
  };
  for (const [name, [regOpts, o = origin]] of Object.entries(cases)) {
    const opts = (await p.post('/admin/passkeys/options', {})).body;
    const r = await p.post('/admin/passkeys', createAuthenticator().register(opts, o, regOpts));
    assert.deepEqual([r.status, r.body], [400, { error: 'passkey_add' }], name);
  }
  assert.deepEqual((await p.post('/admin/passkeys', { id: 'x' })).body, { error: 'passkey_add' }, 'no options step');
  const garbage = await p.req('/admin/passkeys', { method: 'POST', body: '{not json', headers: { 'content-type': 'application/json' } });
  assert.equal(garbage.status, 400);
  assert.equal(passkeyRows(app).length, 0);
  assert.ok(await p.isSignedIn(), 'still signed in with the password');
});

test('existing passkeys are excluded, and the same passkey cannot be saved twice', async (t) => {
  const { app, phone, origin } = await startServer(t);
  const p = phone();
  await p.login();
  const key = createAuthenticator();
  await addPasskey(p, origin, key);
  const { opts, result } = await addPasskey(p, origin, createAuthenticator(), { id: key.creds[0].id });
  assert.deepEqual(opts.excludeCredentials, [{ id: key.creds[0].id.toString('base64url'), type: 'public-key', transports: ['internal', 'hybrid'] }]);
  assert.deepEqual([result.status, result.body], [409, { error: 'passkey_exists' }]);
  assert.equal(passkeyRows(app).length, 1);
});

test('phone names are cleaned up, numbered when left empty, and shown safely', async (t) => {
  const { app, phone, origin } = await startServer(t);
  const p = phone();
  await p.login();
  await addPasskey(p, origin, createAuthenticator(), { label: '   ' });
  await addPasskey(p, origin, createAuthenticator(), { label: ` <b>Ra\u0000mu's\u202e  phone</b> ${'x'.repeat(60)}` });
  await addPasskey(p, origin, createAuthenticator(), { label: null });
  const labels = passkeyRows(app).map((r) => r.label);
  assert.equal(labels[0], 'Phone 1');
  assert.equal(labels[1], `<b>Ramu's phone</b> ${'x'.repeat(20)}`);
  assert.equal(labels[1].length, 40);
  assert.equal(labels[2], 'Phone 3');
  const page = await p.page('/admin/passkeys');
  assert.match(page, /&lt;b&gt;Ramu&#39;s phone&lt;\/b&gt;/);
  assert.doesNotMatch(page, /<b>Ramu/);
  assert.equal(cleanLabel(null), '');
});

test('removing a passkey signs that phone out right away; other phones stay signed in', async (t) => {
  const { app, phone, origin } = await startServer(t);
  const admin = phone();
  await admin.login();
  const lostKey = createAuthenticator();
  await addPasskey(admin, origin, lostKey, { label: 'Lost phone' });
  const lost = phone();
  assert.equal((await passkeyLogin(lost, origin, lostKey)).status, 200);
  const office = phone();
  await office.login();
  await office.admin();
  const [row] = passkeyRows(app);

  const confirm = await office.page(`/admin/passkeys/${row.id}/remove`);
  assert.match(confirm, /Remove &quot;Lost phone&quot;\?/);
  assert.match(confirm, /That phone is signed out right away/);
  const res = await office.req(`/admin/passkeys/${row.id}/remove`, { method: 'POST' });
  assert.equal(res.headers.get('location'), '/admin/passkeys?done=passkey_removed');

  assert.equal(passkeyRows(app).length, 0);
  assert.ok(!(await lost.isSignedIn()), 'the lost phone is signed out');
  assert.ok(!(await admin.isSignedIn()), 'the phone that added it was tied to it too');
  assert.ok(await office.isSignedIn());
  assert.match(await office.page('/admin/passkeys?done=passkey_removed'), /Passkey removed\./);
  // And the lost phone can't use the passkey again.
  assert.deepEqual((await passkeyLogin(lost, origin, lostKey)).body, { error: 'passkey_unknown' });
});

test('removing this phone’s own passkey warns first, then signs it out', async (t) => {
  const { app, phone, origin } = await startServer(t);
  const p = phone();
  await p.login();
  await addPasskey(p, origin, createAuthenticator());
  const [row] = passkeyRows(app);
  assert.match(await p.page(`/admin/passkeys/${row.id}/remove`), /This phone signed in with this passkey, so it will be signed out right away\./);
  const res = await p.req(`/admin/passkeys/${row.id}/remove`, { method: 'POST' });
  assert.equal(res.headers.get('location'), '/login?msg=passkey_removed');
  assert.ok(!p.jar.has('sm_session'));
  assert.match(await p.page('/login?msg=passkey_removed'), /Passkey removed\./);
});

test('removing a passkey that does not exist shows Not found', async (t) => {
  const { phone } = await startServer(t);
  const p = phone();
  await p.login();
  await p.admin();
  for (const id of ['999', 'abc', '1.5']) {
    assert.equal((await p.req(`/admin/passkeys/${id}/remove`)).status, 404, id);
    assert.equal((await p.req(`/admin/passkeys/${id}/remove`, { method: 'POST' })).status, 404, id);
  }
});

test('passkey requests from another website are refused', async (t) => {
  const { phone } = await startServer(t);
  const p = phone();
  const res = await p.req('/passkey/login/options', { method: 'POST', headers: { origin: 'https://evil.example' } });
  assert.equal(res.status, 403);
});

test('with PUBLIC_URL set, passkeys belong to that address only', async (t) => {
  const { phone, origin } = await startServer(t, { PUBLIC_URL: 'https://cars.example.com/some/path' });
  const p = phone();
  await p.login();
  const key = createAuthenticator();
  const { opts, result } = await addPasskey(p, 'https://cars.example.com', key);
  assert.equal(opts.rp.id, 'cars.example.com');
  assert.equal(result.status, 200);
  assert.equal((await passkeyLogin(phone(), origin, key)).status, 400, 'the local address is not accepted');
  assert.equal((await passkeyLogin(phone(), 'https://cars.example.com', key)).status, 200);
});

test('behind the tunnel, the address comes from the forwarded headers', () => {
  const req = { protocol: 'https', host: 'cars.example.com' };
  assert.deepEqual(relyingParty({ publicUrl: null }, req), { origin: 'https://cars.example.com', rpID: 'cars.example.com' });
  assert.deepEqual(relyingParty({ publicUrl: null }, { protocol: 'http', host: 'localhost:3000' }), { origin: 'http://localhost:3000', rpID: 'localhost' });
});

test('challenges expire after 5 minutes and the store cannot grow without limit', () => {
  const res = () => ({ cookies: [], append(_, v) { this.cookies.push(v); } });
  const reqFor = (r) => ({ secure: true, headers: { cookie: r.cookies[0].split(';')[0] } });
  mock.timers.enable({ apis: ['Date'], now: 0 });
  try {
    const store = createChallengeStore();
    const r1 = res();
    store.put({ secure: true }, r1, { kind: 'login', challenge: 'c1' });
    assert.match(r1.cookies[0], /^sm_wa=[\w-]{24}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=300; Secure$/);
    mock.timers.tick(5 * 60 * 1000 + 1);
    const out = res();
    assert.equal(store.take(reqFor(r1), out, 'login'), null);
    assert.match(out.cookies[0], /^sm_wa=; .*Max-Age=0/);

    const r2 = res();
    store.put({}, r2, { kind: 'login', challenge: 'c2' });
    assert.equal(store.take(reqFor(r2), res(), 'login').challenge, 'c2');
    assert.equal(store.take(reqFor(r2), res(), 'login'), null, 'used once only');
    assert.equal(store.take({ headers: {} }, res(), 'login'), null);

    const first = res();
    store.put({}, first, { kind: 'login', challenge: 'oldest' });
    for (let i = 0; i < 1000; i++) store.put({}, res(), { kind: 'login', challenge: String(i) });
    assert.equal(store.size, 1000);
    assert.equal(store.take(reqFor(first), res(), 'login'), null, 'oldest one was dropped');
  } finally {
    mock.timers.reset();
  }
});
