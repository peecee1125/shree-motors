// Generates the README screenshots at iPhone SE (2nd gen) resolution (750x1334) into docs/screenshots/.
// Runs the app on a temporary data folder with sample bills; needs Google Chrome.
// Usage: npm run screenshots
import fs from 'node:fs';
import path from 'node:path';
import { startApp, launchChrome, signIn, makeBillPhoto, IPHONE_SE_2, PASSWORD } from '../e2e/helpers.js';

const OUT = path.join(import.meta.dirname, '..', 'docs', 'screenshots');

const SAMPLES = [
  { reg: 'MH12AB1234', date: '2025-12-02', customer: 'R. Sharma', billNo: '0871',
    items: [['General service', 1800], ['Engine oil 3.5L', 2450], ['Oil filter', 350]] },
  { reg: 'MH12AB1234', date: '2026-06-14', customer: 'R. Sharma', billNo: '1123',
    items: [['Front brake pads', 2100], ['Brake fluid', 450], ['Labour', 600]] },
  { reg: 'KA01XY1234', date: '2026-11-20', customer: 'A. Patel', billNo: '1340',
    items: [['AC gas refill', 2200], ['Cabin filter', 650]] },
  { reg: 'DL3CAB9876', date: '2026-12-10', customer: 'S. Verma', billNo: '1402',
    items: [['Battery 35Ah', 5600], ['Terminal cleaning', 200]] },
];

const ddmmyyyy = (iso) => iso.split('-').reverse().join('/');

async function main() {
  const browser = await launchChrome();
  if (!browser) throw new Error('Google Chrome is needed to take screenshots.');
  const srv = await startApp({ BACKUP_HOUR: 'off' });
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.rmSync(path.join(OUT, f));

  try {
    const photo = (name, opts) => makeBillPhoto(browser, path.join(srv.dir, `${name}.jpg`), opts);
    const page = await (await browser.newContext(IPHONE_SE_2)).newPage();
    const shot = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });
      console.log(`  ${name}.png`);
    };
    const photosReady = () => page.waitForFunction(() => !document.querySelector('.preview.busy'));
    const clearDraft = () => page.evaluate(() => window.SMStore.clearDraft());
    const addBill = async (reg, files, date) => {
      await page.goto(`${srv.url}/add`);
      await page.fill('#reg', reg);
      await page.setInputFiles('#photo-input', files);
      await photosReady();
      if (date) await page.fill('#bill_date', date);
      await page.click('#save-btn');
      await page.waitForURL(/msg=saved/);
    };

    // Sign in
    await page.goto(`${srv.url}/login`);
    await page.fill('#password', PASSWORD);
    await shot('01-sign-in');
    await signIn(page, srv.url);

    // Past bills to search through
    for (const [i, s] of SAMPLES.entries()) {
      await addBill(s.reg, await photo(`old${i}`, { ...s, date: ddmmyyyy(s.date) }), s.date);
    }

    await page.goto(`${srv.url}/`);
    await shot('02-home');

    // Add a new two-page bill
    const today = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const newBill = { reg: 'MH12AB1234', date: today, customer: 'R. Sharma', billNo: '1466',
      items: [['Clutch plate', 4800], ['Clutch cable', 650], ['Labour', 1200], ['Wheel alignment', 500]] };
    const page1 = await photo('new1', { ...newBill, pages: 2 });
    const page2 = await photo('new2', { ...newBill, items: [['Coolant top-up', 300], ['Washing', 250]], page: 2, pages: 2 });

    await page.goto(`${srv.url}/add`);
    await shot('03-add-bill');
    await page.fill('#reg', 'mh 12 ab 1234');
    await page.setInputFiles('#photo-input', [page1, page2]);
    await photosReady();
    await page.locator('#reg').blur();
    await shot('04-add-bill-with-photos');
    await page.click('#save-btn');
    await page.waitForURL(/msg=saved/);
    await shot('05-bill-saved');

    // Full-screen photo viewer
    const billUrl = page.url().replace(/\?.*$/, '');
    await page.goto(`${billUrl}/pages/1`);
    await page.waitForLoadState('networkidle');
    await shot('06-photo-viewer');

    // Find bills
    await page.goto(`${srv.url}/search`);
    await shot('07-find-bills');
    await page.fill('#q', '1234');
    await page.click('button[type=submit]');
    await page.waitForLoadState('networkidle');
    await shot('08-search-last-4-digits');
    await page.click('.car-row >> nth=0');
    await page.waitForLoadState('networkidle');
    await shot('09-car-history');

    // Duplicate warning
    await page.goto(`${srv.url}/add?reg=MH12AB1234`);
    await page.setInputFiles('#photo-input', page1);
    await photosReady();
    await page.click('#save-btn');
    await page.waitForSelector('#dup-box:not([hidden])');
    await page.waitForTimeout(600);
    await shot('10-duplicate-warning');
    await page.click('#dup-no');
    await clearDraft();

    // Fixing mistakes
    await page.goto(`${billUrl}/edit`);
    await shot('11-change-car-number');
    await page.goto(`${billUrl}/delete`);
    await page.waitForLoadState('networkidle');
    await shot('12-delete-bill');

    // Backup
    await page.goto(`${srv.url}/backup`);
    await page.click('button[type=submit]');
    await page.waitForURL(/msg=backup_done/);
    await shot('13-backup-and-sign-out');
    await page.goto(`${srv.url}/logout`);
    await shot('14-sign-out-confirm');

    // Hindi
    await page.goto(`${srv.url}/lang/hi?next=/`);
    await shot('15-home-hindi');
    await page.goto(`${srv.url}/add`);
    await shot('16-add-bill-hindi');
  } finally {
    await browser.close();
    await srv.stop();
  }
}

console.log(`Writing screenshots to ${path.relative(process.cwd(), OUT)}/`);
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
