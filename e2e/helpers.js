// Shared helpers for browser tests and the screenshot script: runs the app on a temporary
// data folder and drives Google Chrome at iPhone SE (2nd gen) size.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

export const PASSWORD = 'demo-password-123';
export const ADMIN_PASSWORD = 'demo-admin-password-123';

// iPhone SE (2nd gen): 375x667 points, 2x pixels = 750x1334 screenshots.
export const IPHONE_SE_2 = {
  viewport: { width: 375, height: 667 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
};

export async function startApp(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-e2e-'));
  const config = loadConfig({ DATA_DIR: dir, APP_PASSWORD: PASSWORD, ADMIN_PASSWORD, ...env });
  const app = createApp(config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return {
    dir,
    config,
    app,
    url: `http://127.0.0.1:${server.address().port}`,
    async stop() {
      await new Promise((r) => server.close(r));
      app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function launchChrome() {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch (err) {
    return null;
  }
}

// Opens Admin on a signed-in page (asks for the admin password if needed).
export async function enterAdmin(page, url) {
  await page.goto(`${url}/admin`);
  if (await page.isVisible('#admin-password')) {
    await page.fill('#admin-password', ADMIN_PASSWORD);
    await page.click('main button[type=submit]');
    await page.waitForSelector('.admin-nav');
  }
}

export async function signIn(page, url) {
  await page.goto(`${url}/login`);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL(`${url}/`);
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Draws a believable workshop service bill and saves it as a JPEG photo, to use as an upload.
export async function makeBillPhoto(browser, file, { reg, date, billNo, customer, items, page = 1, pages = 1 }) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1200 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const total = items.reduce((s, [, amt]) => s + amt, 0);
  const rows = items.map(([desc, amt], i) =>
    `<tr><td>${i + 1}</td><td>${escapeHtml(desc)}</td><td class="r">${amt.toLocaleString('en-IN')}.00</td></tr>`).join('');
  await p.setContent(`<!doctype html><html><head><style>
    body { margin: 0; background: #d9d3c4; font-family: Georgia, serif; }
    .paper { margin: 40px; height: 1080px; background: #fffdf6; box-shadow: 0 6px 20px rgba(0,0,0,.35);
      padding: 40px 48px; box-sizing: border-box; transform: rotate(-1.2deg); color: #222; }
    h1 { margin: 0; text-align: center; font-size: 46px; letter-spacing: 2px; color: #7a1010; }
    .sub { text-align: center; font-size: 18px; margin-bottom: 18px; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 24px; font-size: 22px; border-top: 3px double #7a1010;
      border-bottom: 3px double #7a1010; padding: 16px 0; }
    .hand { font-family: "Bradley Hand", "Segoe Print", cursive; font-size: 30px; color: #12308a; }
    table { width: 100%; border-collapse: collapse; margin-top: 18px; font-size: 22px; }
    th, td { border: 1px solid #999; padding: 10px; } th { background: #f1e9d2; } .r { text-align: right; }
    .total { font-size: 28px; text-align: right; margin-top: 18px; font-weight: bold; }
    .foot { margin-top: 60px; display: flex; justify-content: space-between; font-size: 20px; }
  </style></head><body><div class="paper">
    <h1>SHREE MOTORS</h1>
    <div class="sub">Car Service &amp; Repairs · Main Road · Ph. 98XXX XXXXX</div>
    <div class="meta">
      <div>Bill No: <span class="hand">${escapeHtml(billNo)}</span></div>
      <div>Date: <span class="hand">${escapeHtml(date)}</span></div>
      <div>Car No: <span class="hand">${escapeHtml(reg)}</span></div>
      <div>Name: <span class="hand">${escapeHtml(customer)}</span></div>
    </div>
    <table><tr><th>#</th><th>Work / Parts</th><th class="r">Amount (₹)</th></tr>${rows}</table>
    <div class="total">Total: ₹ ${total.toLocaleString('en-IN')}.00</div>
    <div class="foot"><span>Page ${page} of ${pages}</span><span>Signature: <span class="hand">S. Kumar</span></span></div>
  </div></body></html>`);
  await p.screenshot({ path: file, type: 'jpeg', quality: 88 });
  await ctx.close();
  return file;
}
