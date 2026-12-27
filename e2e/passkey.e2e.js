// Browser tests for passkey sign-in (public/passkey.js), using Chrome's built-in virtual authenticator
// in place of a phone's fingerprint / Face ID. Needs Google Chrome. Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, launchChrome, PASSWORD, IPHONE_SE_2 } from './helpers.js';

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

async function addPasskey(page, label) {
  await page.goto(`${url}/passkeys`);
  await page.fill('#passkey-label', label);
  await page.fill('#passkey-password', PASSWORD);
  await page.click('#passkey-add-btn');
  await page.waitForURL(`${url}/passkeys?msg=passkey_added`);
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
  // Before a passkey, the login page shows the password first and passkey as a smaller option.
  await page.goto(`${url}/passkeys`);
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

test('wrong password when adding a passkey shows a message and clears the password', { skip: skip() }, async () => {
  const phone = await newPhone();
  const { page } = phone;
  await passwordSignIn(page);
  const before = passkeys().length;
  await page.goto(`${url}/passkeys`);
  await page.fill('#passkey-password', 'wrong-password');
  await page.click('#passkey-add-btn');
  await page.waitForSelector('#passkey-error:not([hidden])');
  assert.equal(await page.textContent('#passkey-error'), 'Wrong password. Try again.');
  assert.equal(await page.inputValue('#passkey-password'), '');
  assert.ok(await page.isEnabled('#passkey-add-btn'));
  assert.equal(await page.textContent('#passkey-add-btn span'), 'Add passkey for this phone');
  assert.equal((await phone.credentials()).length, 0);
  assert.equal(passkeys().length, before);
  await phone.ctx.close();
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
  await page.fill('#passkey-password', PASSWORD);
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
  await office.page.goto(`${url}/passkeys/${id}/remove`);
  await office.page.click('button.danger');
  await office.page.waitForURL(`${url}/passkeys?msg=passkey_removed`);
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
  await phone.page.goto(`${url}/passkeys`);
  assert.ok(await phone.page.isVisible('#passkey-unsupported'));
  assert.ok(await phone.page.isHidden('#passkey-add'));
  assert.deepEqual(phone.errors, []);
  await phone.ctx.close();
});

test('passkey screens work in Hindi too', { skip: skip() }, async () => {
  const phone = await newPhone();
  const { page } = phone;
  await passwordSignIn(page);
  await page.goto(`${url}/lang/hi?next=/passkeys`);
  assert.match(await page.textContent('h2'), /इस फ़ोन के लिए पासकी जोड़ें/);
  await page.fill('#passkey-password', 'wrong-password');
  await page.click('#passkey-add-btn');
  await page.waitForSelector('#passkey-error:not([hidden])');
  assert.equal(await page.textContent('#passkey-error'), 'गलत पासवर्ड। फिर से कोशिश करें।');
  await phone.ctx.close();
});
