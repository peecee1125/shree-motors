// Draws the PNG app icons (iPhone Home Screen, Android) from public/icon.svg using Chrome.
// Run with: npm run icons
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome } from '../e2e/helpers.js';

const dir = path.join(import.meta.dirname, '..', 'public');
const svg = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8');
const browser = await launchChrome();
if (!browser) throw new Error('Google Chrome is needed to draw the icons');
const page = await browser.newPage();
// iPhone icons must be square without transparency; iOS rounds the corners itself.
for (const [size, rounded] of [[180, false], [192, true], [512, true]]) {
  await page.setViewportSize({ width: size, height: size });
  const art = rounded ? svg : svg.replace('rx="22"', 'rx="0"');
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${art}`);
  await page.screenshot({ path: path.join(dir, `icon-${size}.png`), omitBackground: rounded });
  console.log(`icon-${size}.png`);
}
await browser.close();
