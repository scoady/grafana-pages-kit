// Headless check through the real local host: mounts the page, waits for `ready`, records page errors,
// and writes dist/<name>.png. Uses the scaffold's playwright-core with an installed Edge or Chrome.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT } from './paths.mjs';
import { startServer } from './server.mjs';

export async function screenshot(name, { theme, width, height, mode, port, click, wait, suffix }) {
  const require = createRequire(path.join(ROOT, 'package.json'));
  const { chromium } = require('playwright-core');
  const server = await startServer({ pages: [name], port });
  // Wait for the first build before loading the host.
  await new Promise((r) => setTimeout(r, 300));
  let browser;
  for (const channel of process.env.GPAGES_BROWSER ? [] : ['msedge', 'chrome']) {
    try {
      browser = await chromium.launch({ channel, headless: true });
      break;
    } catch {
      // Try the next installed browser.
    }
  }
  if (!browser) {
    if (!process.env.GPAGES_BROWSER) {
      await server.close();
      throw new Error('No Edge or Chrome found. Set GPAGES_BROWSER to a Chromium executable path.');
    }
    browser = await chromium.launch({ executablePath: process.env.GPAGES_BROWSER, headless: true });
  }
  const problems = [];
  try {
    const page = await browser.newPage({ viewport: { width, height } });
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console: ${msg.text()}`);
    });
    page.on('pageerror', (err) => problems.push(`host error: ${err.message}`));
    const url = `${server.address}?page=${encodeURIComponent(name)}&theme=${theme}&mode=${mode}&chrome=0`;
    page.on("response", (r) => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.url().replace(server.address, "/")}`); });
    await page.goto(url);
    await page.waitForFunction(() => /Ready|error|failed/i.test(document.getElementById('status')?.textContent ?? '') ||
      !document.getElementById('overlay').hidden, null, { timeout: 30000 });
    const status = await page.evaluate(() => document.getElementById('status').textContent);
    const overlay = await page.evaluate(() => (document.getElementById('overlay').hidden ? '' : document.getElementById('overlay').textContent));
    await page.waitForTimeout(800);
    // --click "Next shot,Next shot" presses buttons by accessible name inside the page frame, in order.
    for (const label of (click ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
      await page.frameLocator('iframe').first().getByRole('button', { name: label }).first().click();
      await page.waitForTimeout(150);
    }
    if (wait) await page.waitForTimeout(wait);
    fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
    const out = path.join(ROOT, 'dist', `${name}${theme === 'light' ? '-light' : ''}${suffix ?? ''}.png`);
    await page.screenshot({ path: out });
    console.log(`Status: ${status || '(none)'}`);
    if (overlay) console.log(overlay);
    for (const problem of problems) console.log(problem);
    console.log(`Screenshot: ${path.relative(ROOT, out)}`);
    if (overlay || /error|failed/i.test(status)) process.exitCode = 1;
  } finally {
    await browser.close();
    await server.close();
  }
}
