// Browser tests for the page scripts (public/add.js, public/viewer.js). Needs Google Chrome.
// Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startApp, launchChrome, signIn, makeBillPhoto, IPHONE_SE_2 } from './helpers.js';

let srv, page, photo1, photo2;
const browser = await launchChrome();

before(async () => {
  srv = await startApp();
  if (!browser) return;
  const items = [['Engine oil change', 2400], ['Oil filter', 350]];
  photo1 = await makeBillPhoto(browser, path.join(srv.dir, 'bill1.jpg'), { reg: 'MH12AB1234', date: '20/12/2026', billNo: '101', customer: 'R. Sharma', items });
  photo2 = await makeBillPhoto(browser, path.join(srv.dir, 'bill2.jpg'), { reg: 'MH12AB1234', date: '20/12/2026', billNo: '101', customer: 'R. Sharma', items, page: 2, pages: 2 });
  page = await (await browser.newContext(IPHONE_SE_2)).newPage();
  page.on('pageerror', (err) => assert.fail(`Page error: ${err.message}`));
  await signIn(page, srv.url);
});

after(async () => {
  await browser?.close();
  await srv.stop();
});

const skip = () => (browser ? false : 'Google Chrome is not installed');
const db = () => srv.app.db;

test('add a two-page bill: pages listed, shrunk, thumbnails made, bill saved', { skip: skip() }, async () => {
  await page.goto(`${srv.url}/add`);
  await page.fill('#reg', 'mh12ab1234');
  assert.equal(await page.inputValue('#reg'), 'MH12AB1234');

  assert.equal(await page.getAttribute('#camera-input', 'capture'), 'environment');
  assert.equal(await page.textContent('#camera-text'), 'Take photo');
  await page.setInputFiles('#camera-input', photo1);
  assert.equal(await page.textContent('#camera-text'), 'Next page');
  await page.setInputFiles('#photo-input', photo2);
  assert.equal(await page.textContent('#bill_date_text'), 'dd/mm/yyyy');
  await page.fill('#bill_date', '2026-03-05');
  assert.equal(await page.textContent('#bill_date_text'), '05/03/2026');
  await page.fill('#bill_date', '');
  assert.equal(await page.textContent('#bill_date_text'), 'dd/mm/yyyy');
  assert.deepEqual(await page.locator('.preview span').allTextContents(), ['Page 1', 'Page 2']);

  await page.click('#save-btn');
  await page.waitForURL(/\/bills\/\d+\?msg=saved/);
  assert.match(await page.textContent('.notice.ok'), /Bill saved/);

  const photos = db().prepare('SELECT file_path, thumb_path, mime_type FROM photos ORDER BY id').all();
  assert.equal(photos.length, 2);
  for (const p of photos) {
    assert.equal(p.mime_type, 'image/jpeg');
    assert.ok(p.thumb_path, 'thumbnail stored');
    const thumbSize = fs.statSync(path.join(srv.config.photosDir, p.thumb_path)).size;
    assert.ok(thumbSize < 60_000, `thumbnail is small (${thumbSize} bytes)`);
  }
});

test('removing a page renumbers the rest', { skip: skip() }, async () => {
  await page.goto(`${srv.url}/add`);
  await page.setInputFiles('#photo-input', [photo1, photo2, photo1]);
  await page.locator('.preview button').nth(0).click();
  assert.deepEqual(await page.locator('.preview span').allTextContents(), ['Page 1', 'Page 2']);
});

test('missing car number or photo shows a clear message without uploading', { skip: skip() }, async () => {
  await page.goto(`${srv.url}/add`);
  await page.click('#save-btn');
  assert.equal(await page.textContent('#form-error'), 'Please type a correct car number.');
  await page.fill('#reg', 'KA01XY1234');
  await page.click('#save-btn');
  assert.equal(await page.textContent('#form-error'), 'Please add at least one photo of the bill.');
});

test('a second bill for the same car on the same day asks first', { skip: skip() }, async () => {
  const count = () => db().prepare("SELECT COUNT(*) AS n FROM bills WHERE reg_no = 'MH12AB1234'").get().n;
  await page.goto(`${srv.url}/add?reg=MH12AB1234`);
  await page.setInputFiles('#photo-input', photo1);
  await page.click('#save-btn');
  await page.waitForSelector('#dup-box:not([hidden])');
  assert.ok(await page.isHidden('#save-btn'));

  await page.click('#dup-no');
  assert.ok(await page.isHidden('#dup-box'));
  assert.equal(await page.textContent('#save-btn'), 'Save Bill');
  assert.equal(count(), 1);

  await page.click('#save-btn');
  await page.click('#dup-yes');
  await page.waitForURL(/msg=saved/);
  assert.equal(count(), 2);
});

test('server-side errors come back as a message and keep the chosen photos', { skip: skip() }, async () => {
  await page.goto(`${srv.url}/add`);
  await page.fill('#reg', 'KA01XY1234');
  await page.setInputFiles('#photo-input', photo1);
  await page.evaluate(() => { document.getElementById('bill_date').removeAttribute('max'); });
  await page.fill('#bill_date', '2999-01-01');
  await page.click('#save-btn');
  await page.waitForFunction(() => !document.getElementById('form-error').hidden);
  assert.equal(await page.textContent('#form-error'), 'Bill date is not correct.');
  assert.equal(await page.locator('.preview').count(), 1);
  assert.ok(await page.isEnabled('#save-btn'));
});

test('lost connection shows a retry message', { skip: skip() }, async () => {
  await page.goto(`${srv.url}/add`);
  await page.fill('#reg', 'KA01XY1234');
  await page.setInputFiles('#photo-input', photo1);
  await page.route('**/bills', (route) => route.abort('internetdisconnected'));
  await page.click('#save-btn');
  await page.waitForFunction(() => !document.getElementById('form-error').hidden);
  assert.match(await page.textContent('#form-error'), /Check internet/);
  await page.unroute('**/bills');
});

test('viewer: next/previous by swipe and keys, close returns to the bill', { skip: skip() }, async () => {
  const id = db().prepare('SELECT bill_id FROM photos ORDER BY id LIMIT 1').get().bill_id;
  await page.goto(`${srv.url}/bills/${id}`);
  await page.click('.photos figure a >> nth=0');
  await page.waitForURL(`${srv.url}/bills/${id}/pages/1`);
  assert.equal(await page.textContent('.viewer-count'), 'Page 1 of 2');

  const swipe = (fromX, toX) => page.evaluate(([a, b]) => {
    const touch = (x) => new Touch({ identifier: 1, target: document.body, clientX: x, clientY: 300 });
    document.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(a)], changedTouches: [touch(a)] }));
    document.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch(b)] }));
  }, [fromX, toX]);

  await swipe(300, 60);
  await page.waitForURL(/pages\/2$/);
  await swipe(60, 300);
  await page.waitForURL(/pages\/1$/);
  await swipe(200, 180); // too short to count
  await page.keyboard.press('ArrowRight');
  await page.waitForURL(/pages\/2$/);
  await page.click('#viewer-close');
  await page.waitForURL(`${srv.url}/bills/${id}`);
});

test('search by last 4 digits lists matching cars with thumbnails', { skip: skip() }, async () => {
  await page.goto(`${srv.url}/search`);
  await page.fill('#q', '1234');
  await page.click('button[type=submit]');
  await page.waitForURL(/\/cars\/MH12AB1234/);
  const thumb = await page.getAttribute('.bill-card img', 'src');
  assert.match(thumb, /\/photos\/\d+\/thumb$/);
  const ok = await page.evaluate(async (src) => (await fetch(src)).headers.get('content-type'), thumb);
  assert.equal(ok, 'image/jpeg');
});

test('Chrome reports no warnings or issues on any page', { skip: skip() }, async () => {
  const ctx = await browser.newContext(IPHONE_SE_2);
  const p = await ctx.newPage();
  const problems = [];
  const cdp = await ctx.newCDPSession(p);
  cdp.on('Audits.issueAdded', ({ issue }) => problems.push(`${p.url()}: ${issue.code} ${JSON.stringify(issue.details)}`));
  cdp.on('Log.entryAdded', ({ entry }) => problems.push(`${p.url()}: ${entry.level} ${entry.text}`));
  p.on('console', (m) => { if (m.type() !== 'log') problems.push(`${p.url()}: ${m.type()} ${m.text()}`); });
  const visit = async (url) => {
    await p.goto(url);
    await cdp.send('Audits.enable');
    await cdp.send('Log.enable');
    await p.waitForTimeout(200);
  };
  await visit(`${srv.url}/login`);
  await signIn(p, srv.url);
  const billId = db().prepare('SELECT id FROM bills WHERE deleted_at IS NULL LIMIT 1').get().id;
  for (const u of ['/', '/add', '/search', '/search?q=1234', '/cars/MH12AB1234', `/bills/${billId}`,
    `/bills/${billId}/pages/1`, `/bills/${billId}/edit`, '/backup']) {
    await visit(srv.url + u);
  }
  await ctx.close();
  assert.deepEqual(problems, []);
});
