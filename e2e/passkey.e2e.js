// Browser tests for passkey sign-in (public/passkey.js), using Chrome's built-in virtual authenticator
// in place of a phone's fingerprint / Face ID. Needs Google Chrome. Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, launchChrome, enterAdmin, PASSWORD, IPHONE_SE_2 } from './helpers.js';

let srv, url;
const browser = await launchChrome();
const skip = () => (browser ? false : 'Google Chrome is not installed');

before(async () => {
  srv = await startApp();
  // Passkeys need a domain name, not an IP address; localhost counts as a secure address.
  url = srv.url.replace('127.0.0.1', 'localhost');
});

after(async () => {
  await browser?.close();
  await srv.stop();
});

const passkeys = () => srv.app.db.prepare('SELECT * FROM passkeys ORDER BY id').all();

// A phone: its own browser storage plus a virtual fingerprint reader that keeps its passkeys.
async function newPhone({ authenticator = true } = {}) {
  const ctx = await browser.newContext(IPHONE_SE_2);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const phone = { ctx, page, errors };
  if (authenticator) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    phone.credentials = async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;
    phone.setVerified = (isUserVerified) => cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified });
  }
  return phone;
}

async function passwordSignIn(page) {
  await page.goto(`${url}/login`);
  await page.fill('#password', PASSWORD);
  await page.click('#password-submit');
  await page.waitForURL(`${url}/`);
}

// Passkeys are added in Admin, on the phone itself.
async function addPasskey(page, label) {
  await enterAdmin(page, url);
  await page.goto(`${url}/admin/passkeys`);
  await page.fill('#passkey-label', label);
  await page.click('#passkey-add-btn');
  await page.waitForURL(`${url}/admin/passkeys?done=passkey_added`);
}

async function signOut(page) {
  await page.goto(`${url}/logout`);
  await page.click('button.danger');
  await page.waitForURL(/\/login/);
}

test('add a passkey on a phone, sign out, and sign back in with fingerprint', { skip: skip() }, async () => {
  const phone = await newPhone();
  const { page } = phone;
  await passwordSignIn(page);
  // Admin is reached from Backup & sign out.
  await page.goto(`${url}/backup`);
  await page.click('a[href="/admin"]');
  await enterAdmin(page, url);
  await page.click('.admin-nav a[href="/admin/passkeys"]');
  assert.ok(await page.isHidden('#passkey-unsupported'));
  assert.ok(await page.isVisible('#passkey-add'));

  await addPasskey(page, 'Workshop iPhone');
  assert.match(await page.textContent('.notice.ok'), /Passkey added/);
  assert.match(await page.textContent('.passkey-list'), /Workshop iPhone\s*This phone/);
  const creds = await phone.credentials();
  assert.equal(creds.length, 1);
  assert.ok(creds[0].isResidentCredential);
  assert.equal(creds[0].rpId, 'localhost');
  assert.equal(passkeys()[0].credential_id, creds[0].credentialId.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));

  await signOut(page);
  // Now passkey sign-in is the big main button, and the password is the backup.
  assert.ok(await page.isVisible('#passkey-btn'));
  assert.ok(await page.isVisible('#passkey-or'));
  assert.ok(await page.isHidden('#passkey-alt'));
  assert.match(await page.getAttribute('#password-submit', 'class'), /secondary/);
  assert.notEqual(await page.evaluate(() => document.activeElement.id), 'password', 'keyboard stays closed');
  await page.click('#passkey-btn');
  await page.waitForURL(`${url}/`);
  assert.ok(passkeys()[0].last_used_at);
  assert.deepEqual(phone.errors, []);
  await phone.ctx.close();
});

test('a phone that has not used a passkey here still gets a smaller passkey button', { skip: skip() }, async () => {
  const phone = await newPhone();
  await phone.page.goto(`${url}/login`);
  assert.ok(await phone.page.isHidden('#passkey-box'));
  assert.ok(await phone.page.isVisible('#passkey-alt'));
  assert.match(await phone.page.getAttribute('#password-submit', 'class'), /primary/);
  assert.equal(await phone.page.evaluate(() => document.activeElement.id), 'password');
  await phone.ctx.close();
});

test('a wrong admin password shows a message; the right one opens Admin', { skip: skip() }, async () => {
  const phone = await newPhone();
  const { page } = phone;
  await passwordSignIn(page);
  await page.goto(`${url}/admin`);
  await page.fill('#admin-password', 'wrong-password');
  await page.click('main button[type=submit]');
  assert.equal(await page.textContent('.notice.err'), 'Wrong admin password.');
  assert.equal(await page.inputValue('#admin-password'), '');
  await enterAdmin(page, url);
  assert.equal(await page.textContent('.admin-nav a[aria-current="page"]'), 'System');
  await page.click('.admin-leave button');
  await page.waitForURL(`${url}/backup`);
  await page.goto(`${url}/admin/passkeys`);
  assert.ok(await page.isVisible('#admin-password'), 'leaving admin asks for the password again');
  assert.deepEqual(phone.errors, []);
  await phone.ctx.close();
});

test('expired Admin during either passkey POST prompts for its password and recovers', { skip: skip() }, async () => {
  for (const endpoint of ['/admin/passkeys/options', '/admin/passkeys']) {
    const phone = await newPhone();
    try {
      const { page, ctx } = phone;
      await passwordSignIn(page);
      await enterAdmin(page, url);
      await page.goto(`${url}/admin/passkeys`);
      const count = passkeys().length;
      const [cookie] = (await ctx.cookies()).filter((c) => c.name === 'sm_admin');
      const data = JSON.parse(Buffer.from(cookie.value.split('.')[0], 'base64url'));
      const payload = Buffer.from(JSON.stringify({ ...data, exp: Date.now() - 1 })).toString('base64url');
      const key = crypto.createHash('sha256').update(`${srv.config.sessionSecret}:admin:${srv.config.adminPassword}`).digest();
      const value = `${payload}.${crypto.createHmac('sha256', key).update(payload).digest('base64url')}`;
      await page.route(`${url}${endpoint}`, async (route) => {
        await ctx.addCookies([{ ...cookie, value }]);
        const headers = route.request().headers();
        await route.continue({ headers: { ...headers, cookie: headers.cookie.replace(/sm_admin=[^;]+/, `sm_admin=${value}`) } });
      });
      await page.fill('#passkey-label', `Expiry ${endpoint}`);
      await page.click('#passkey-add-btn');
      await page.waitForURL(`${url}/admin`);
      assert.ok(await page.isVisible('#admin-password'));
      assert.equal(passkeys().length, count, 'expired grant cannot save a credential');
      await page.unroute(`${url}${endpoint}`);
      await addPasskey(page, `Recovered ${endpoint}`);
      assert.equal(passkeys().length, count + 1);
      assert.ok(await page.isVisible('.admin-nav'), 'registration keeps the renewed Admin grant');
      assert.deepEqual(phone.errors, []);
    } finally {
      await phone.ctx.close();
    }
  }
});

test('cancelling the fingerprint check shows no error and lets you try again', { skip: skip() }, async () => {
  const phone = await newPhone();
  const { page } = phone;
  await passwordSignIn(page);
  await addPasskey(page, 'Cancel test');
  await signOut(page);
  await phone.setVerified(false);
  await page.click('#passkey-btn');
  await page.waitForFunction(() => !document.getElementById('passkey-btn').disabled);
  assert.ok(await page.isHidden('#passkey-error'));
  assert.match(page.url(), /\/login/);
  await phone.setVerified(true);
  await page.click('#passkey-btn');
  await page.waitForURL(`${url}/`);
  await phone.ctx.close();
});

test('the same phone cannot add a second passkey', { skip: skip() }, async () => {
  const phone = await newPhone();
  const { page } = phone;
  await passwordSignIn(page);
  await addPasskey(page, 'Only once');
  const count = passkeys().length;
  await page.click('#passkey-add-btn');
  await page.waitForSelector('#passkey-error:not([hidden])');
  assert.equal(await page.textContent('#passkey-error'), 'This phone already has a passkey.');
  assert.equal(passkeys().length, count);
  await phone.ctx.close();
});

test('a removed passkey: the phone is signed out, told to use the password, and stops offering it', { skip: skip() }, async () => {
  const lost = await newPhone();
  await passwordSignIn(lost.page);
  await addPasskey(lost.page, 'Lost phone');
  const id = passkeys().find((p) => p.label === 'Lost phone').id;

  const office = await newPhone({ authenticator: false });
  await passwordSignIn(office.page);
  await enterAdmin(office.page, url);
  await office.page.goto(`${url}/admin/passkeys/${id}/remove`);
  await office.page.click('button.danger');
  await office.page.waitForURL(`${url}/admin/passkeys?done=passkey_removed`);
  assert.doesNotMatch(await office.page.textContent('main'), /Lost phone/);

  await lost.page.goto(`${url}/`);
  await lost.page.waitForURL(`${url}/login`);
  await lost.page.click('#passkey-btn');
  await lost.page.waitForSelector('#passkey-error:not([hidden])');
  assert.equal(await lost.page.textContent('#passkey-error'), 'This phone’s passkey was removed. Sign in with the password.');
  await lost.page.reload();
  assert.ok(await lost.page.isHidden('#passkey-box'));
  assert.ok(await lost.page.isVisible('#passkey-alt'));
  await lost.ctx.close();
  await office.ctx.close();
});

test('on a phone or address without passkey support, only the password is shown', { skip: skip() }, async () => {
  const phone = await newPhone({ authenticator: false });
  await phone.page.addInitScript(() => { delete window.PublicKeyCredential; });
  await phone.page.goto(`${url}/login`);
  assert.ok(await phone.page.isHidden('#passkey-box'));
  assert.ok(await phone.page.isHidden('#passkey-alt'));
  await passwordSignIn(phone.page);
  await enterAdmin(phone.page, url);
  await phone.page.goto(`${url}/admin/passkeys`);
  assert.ok(await phone.page.isVisible('#passkey-unsupported'));
  assert.ok(await phone.page.isHidden('#passkey-add'));
  assert.deepEqual(phone.errors, []);
  await phone.ctx.close();
});

test('passkey screens work in Hindi too', { skip: skip() }, async () => {
  const phone = await newPhone();
  const { page } = phone;
  await passwordSignIn(page);
  await addPasskey(page, 'Hindi phone');
  await page.goto(`${url}/lang/hi?next=/admin/passkeys`);
  assert.equal(await page.textContent('#passkey-add-btn span'), 'इस फ़ोन के लिए पासकी जोड़ें');
  await page.click('#passkey-add-btn');
  await page.waitForSelector('#passkey-error:not([hidden])');
  assert.equal(await page.textContent('#passkey-error'), 'इस फ़ोन में पहले से पासकी है।');
  await signOut(page);
  assert.equal(await page.textContent('#passkey-btn span'), 'पासकी से लॉग इन करें');
  await phone.ctx.close();
});
