#!/usr/bin/env node
// Sonda de consola: errores/warnings del landing en dev.
import { chromium } from 'playwright';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const msgs = [];
page.on('console', (m) => {
  if (['error', 'warning'].includes(m.type())) msgs.push(`[${m.type()}] ${m.text().slice(0, 500)}`);
});
page.on('pageerror', (e) => msgs.push(`[pageerror] ${String(e).slice(0, 500)}`));
await page.goto('http://localhost:3000', { waitUntil: 'domcontentloaded', timeout: 120000 });
await page.waitForTimeout(9000);
// Scroll corto para ejercitar la secuencia y volver.
await page.evaluate(() => window.scrollTo(0, window.innerHeight * 0.4));
await page.waitForTimeout(1200);
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(1500);
console.log('--- console (error/warning) ---');
console.log(msgs.length ? msgs.join('\n---\n') : '(sin errores ni warnings)');
await browser.close();
