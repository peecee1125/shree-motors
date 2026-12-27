// Browser tests for the page scripts (public/add.js, public/viewer.js). Needs Google Chrome.
// Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startApp, launchChrome, signIn, enterAdmin, makeBillPhoto, IPHONE_SE_2 } from './helpers.js';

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

// Add Bill with no leftover draft or queued uploads from earlier tests.
async function freshAdd(query = '') {
  await page.goto(`${srv.url}/add${query}`);
  await page.evaluate(async () => {
    await window.SMStore.clearDraft();
    for (const b of await window.SMStore.listOutbox()) await window.SMStore.deleteOutbox(b.id);
  });
  await page.goto(`${srv.url}/add${query}`);
}
// Photos are shrunk as soon as they are picked; wait until every page is ready.
const photosReady = () => page.waitForFunction(() => !document.querySelector('.preview.busy'));
async function addPhotos(selector, files) {
  await page.setInputFiles(selector, files);
  await photosReady();
}

test('add a two-page bill: pages listed, shrunk, thumbnails made, bill saved', { skip: skip() }, async () => {
  await freshAdd();
  await page.fill('#reg', 'mh12ab1234');
  assert.equal(await page.inputValue('#reg'), 'MH12AB1234');

  assert.equal(await page.getAttribute('#camera-input', 'capture'), 'environment');
  assert.equal(await page.textContent('#camera-text'), 'Take photo');
  await addPhotos('#camera-input', photo1);
  assert.equal(await page.textContent('#camera-text'), 'Next page');
  await addPhotos('#photo-input', photo2);
  assert.equal(await page.textContent('#bill_date_text'), 'dd/mm/yyyy');
  assert.ok(await page.isHidden('#date-clear'));
  await page.fill('#bill_date', '2026-03-05');
  assert.equal(await page.textContent('#bill_date_text'), '05/03/2026');
  await page.click('#date-clear');
  assert.equal(await page.inputValue('#bill_date'), '');
  assert.equal(await page.textContent('#bill_date_text'), 'dd/mm/yyyy');
  assert.ok(await page.isHidden('#date-clear'));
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

test('a small non-JPEG photo is still stored as JPEG', { skip: skip() }, async () => {
  await freshAdd();
  await page.fill('#reg', 'KL07JP0001');
  // A 1×1 PNG is far smaller than any JPEG of it, which used to keep the original format.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await addPhotos('#photo-input', { name: 'tiny.png', mimeType: 'image/png', buffer: png });
  await page.click('#save-btn');
  await page.waitForURL(/\/bills\/\d+\?msg=saved/);
  const { mime_type, file_path } = db().prepare('SELECT mime_type, file_path FROM photos ORDER BY id DESC LIMIT 1').get();
  assert.equal(mime_type, 'image/jpeg');
  assert.match(file_path, /\.jpg$/);
});

test('removing a page renumbers the rest', { skip: skip() }, async () => {
  await freshAdd();
  await addPhotos('#photo-input', [photo1, photo2, photo1]);
  await page.locator('.preview button').nth(0).click();
  assert.deepEqual(await page.locator('.preview span').allTextContents(), ['Page 1', 'Page 2']);
});

test('picked photos and car number survive leaving the page or switching language', { skip: skip() }, async () => {
  await freshAdd();
  await page.fill('#reg', 'DL3CAB9876');
  await addPhotos('#photo-input', [photo1, photo2]);
  await page.waitForTimeout(500); // draft is saved shortly after the last change
  await page.click('.top-lang');
  await page.waitForURL(`${srv.url}/add`);
  await page.waitForSelector('#draft-note:not([hidden])');
  assert.equal(await page.inputValue('#reg'), 'DL3CAB9876');
  assert.deepEqual(await page.locator('.preview span').allTextContents(), ['पेज 1', 'पेज 2']);
  await page.click('.top-lang');
  await page.waitForURL(`${srv.url}/add`);
});

test('missing or wrong car number, or no photo, shows a clear message without uploading', { skip: skip() }, async () => {
  await freshAdd();
  await page.click('#save-btn');
  assert.equal(await page.textContent('#form-error'), 'Please type a correct car number.');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'reg');
  await page.fill('#reg', 'MHABCDE');
  await page.click('#save-btn');
  assert.equal(await page.textContent('#form-error'), 'Please type a correct car number.');
  await page.fill('#reg', 'KA01XY1234');
  await page.click('#save-btn');
  assert.equal(await page.textContent('#form-error'), 'Please add at least one photo of the bill.');
});

test('a second bill for the same car on the same day asks first', { skip: skip() }, async () => {
  const count = () => db().prepare("SELECT COUNT(*) AS n FROM bills b JOIN cars c ON c.id = b.car_id WHERE c.reg_no = 'MH12AB1234'").get().n;
  await freshAdd('?reg=MH12AB1234');
  await addPhotos('#photo-input', photo1);
  await page.click('#save-btn');
  await page.waitForSelector('#dup-box:not([hidden])');
  assert.ok(await page.isHidden('#save-btn'));
  assert.equal(await page.evaluate(() => document.activeElement.id), 'dup-yes');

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
  await freshAdd();
  await page.fill('#reg', 'KA01XY1234');
  await addPhotos('#photo-input', photo1);
  await page.evaluate(() => { document.getElementById('bill_date').removeAttribute('max'); });
  await page.fill('#bill_date', '2999-01-01');
  await page.click('#save-btn');
  await page.waitForFunction(() => !document.getElementById('form-error').hidden);
  assert.equal(await page.textContent('#form-error'), 'Bill date is not correct.');
  assert.equal(await page.locator('.preview').count(), 1);
  assert.ok(await page.isEnabled('#save-btn'));
});

test('no internet: the bill is kept on the phone and uploads by itself later', { skip: skip() }, async () => {
  const count = () => db().prepare("SELECT COUNT(*) AS n FROM bills b JOIN cars c ON c.id = b.car_id WHERE c.reg_no = 'GJ05QW4321'").get().n;
  await freshAdd();
  await page.fill('#reg', 'GJ05QW4321');
  await addPhotos('#photo-input', [photo1, photo2]);
  await page.route('**/bills', (route) => route.abort('internetdisconnected'));
  await page.click('#save-btn');
  await page.waitForSelector('#draft-note.outbox:not([hidden])');
  assert.match(await page.textContent('#draft-note'), /kept on this phone/);
  assert.equal(await page.locator('.preview').count(), 0, 'form is cleared for the next bill');
  assert.equal(await page.inputValue('#reg'), '');
  assert.equal(await page.evaluate(async () => (await window.SMStore.listOutbox()).length), 1);
  assert.equal(count(), 0);

  await page.unroute('**/bills');
  await page.goto(`${srv.url}/search`); // any page uploads waiting bills
  await page.waitForFunction(() => /uploaded/.test(document.getElementById('outbox').textContent));
  assert.equal(count(), 1);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM photos p JOIN bills b ON b.id = p.bill_id JOIN cars c ON c.id = b.car_id WHERE c.reg_no = 'GJ05QW4321'").get().n, 2);
  assert.equal(await page.evaluate(async () => (await window.SMStore.listOutbox()).length), 0);
});

test('a queued bill the server refuses is reported once and does not block the others', { skip: skip() }, async () => {
  await freshAdd();
  await page.evaluate(async () => {
    const page = { photo: new Blob(['not a photo'], { type: 'text/plain' }), thumb: null, name: 'x.txt' };
    await window.SMStore.addOutbox({ clientId: 'refused-0001', reg: 'RJ14AA0001', billDate: '', pages: [page] });
  });
  await page.goto(`${srv.url}/search`);
  await page.waitForSelector('.outbox-failed');
  assert.match(await page.textContent('.outbox-failed'), /RJ14AA0001 could not be uploaded/);
  await page.click('#outbox button');
  await page.waitForSelector('#outbox', { state: 'hidden' });
  assert.equal(await page.evaluate(async () => (await window.SMStore.listOutbox()).length), 0);
});

test('"Add bill for" a car is not replaced by an unsaved draft for another car', { skip: skip() }, async () => {
  await freshAdd();
  await page.fill('#reg', 'TN09ZZ0009');
  await addPhotos('#photo-input', photo1);
  await page.waitForTimeout(500);
  await page.goto(`${srv.url}/add?reg=MH12AB1234`);
  await page.waitForTimeout(300);
  assert.equal(await page.inputValue('#reg'), 'MH12AB1234');
  assert.equal(await page.locator('.preview').count(), 0);
  assert.ok(await page.isHidden('#draft-note'));
  await page.goto(`${srv.url}/add`); // without a car number the draft comes back
  await page.waitForSelector('#draft-note:not([hidden])');
  assert.equal(await page.inputValue('#reg'), 'TN09ZZ0009');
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
    `/bills/${billId}/pages/1`, `/bills/${billId}/edit`, '/backup', '/admin']) {
    await visit(srv.url + u);
  }
  await enterAdmin(p, srv.url);
  for (const u of ['/admin', '/admin/backups', '/admin/reports', '/admin/reports/bill-list', '/admin/devices',
    '/admin/passkeys', '/admin/deleted']) {
    await visit(srv.url + u);
  }
  await ctx.close();
  assert.deepEqual(problems, []);
});

test('Admin workflow: filter and download a report, rename this phone, and Leave admin closes the gate', { skip: skip() }, async () => {
  const ctx = await browser.newContext(IPHONE_SE_2);
  try {
    const p = await ctx.newPage();
    await signIn(p, srv.url);
    await enterAdmin(p, srv.url);
    await p.click('.admin-nav a[href="/admin/reports"]');
    await p.click('a[href="/admin/reports/bill-list"]');
    await p.fill('#p-from', '2001-01-01');
    await p.fill('#p-to', '2001-01-31');
    await p.click('button:has-text("Show")');
    await p.waitForURL(/from=2001-01-01&to=2001-01-31/);
    const downloaded = p.waitForEvent('download');
    await p.click('a[download]');
    const download = await downloaded;
    assert.match(download.suggestedFilename(), /^shree-motors-bill-list-.*\.csv$/);
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const csv = Buffer.concat(chunks).toString('utf8');
    assert.equal(csv, '\uFEFFBill,Car number,Date,Bill date,Uploaded,Pages,Added by,Link\r\n');
    await p.click('.admin-nav a[href="/admin/devices"]');
    const phone = p.locator('.device-list li').filter({ has: p.locator('.badge', { hasText: 'This phone' }) });
    await phone.locator('input[name="label"]').fill('Office, "Browser"');
    await phone.getByRole('button', { name: 'Rename' }).click();
    await p.waitForURL(/done=renamed/);
    assert.equal(await p.locator('.device-list li').filter({ has: p.locator('.badge', { hasText: 'This phone' }) }).locator('strong').textContent(), 'Office, "Browser"');
    await p.click('.admin-leave button');
    await p.waitForURL(`${srv.url}/backup`);
    await p.goto(`${srv.url}/admin/reports`);
    await p.waitForURL(`${srv.url}/admin`);
    assert.ok(await p.isVisible('#admin-password'));
    await p.goto(`${srv.url}/`);
    assert.equal(p.url(), `${srv.url}/`, 'Leave admin retains workshop sign-in');
  } finally {
    await ctx.close();
  }
});
