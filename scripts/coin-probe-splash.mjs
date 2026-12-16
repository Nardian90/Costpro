#!/usr/bin/env node
// Sonda de diagnóstico: tiempos del splash y banner de cookies.
import { chromium } from 'playwright';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const t0 = Date.now();
await page.goto('http://localhost:3000', { waitUntil: 'domcontentloaded', timeout: 120000 });

// Log del ciclo de vida del splash
await page.evaluate(() => {
  const obs = new MutationObserver(() => {
    const el = document.querySelector('.adn-splash');
    if (!el) { console.log('PAGELOG splash-detached', Date.now() % 100000); obs.disconnect(); }
  });
  obs.observe(document.documentElement, { childList: true, subtree: true });
});
page.on('console', (msg) => { if (msg.text().startsWith('PAGELOG')) console.log(msg.text(), 'at', Date.now() - t0, 'ms'); });

const seen = [];
for (let i = 0; i < 40; i++) {
  const has = await page.evaluate(() => !!document.querySelector('.adn-splash'));
  seen.push(`${Date.now() - t0}ms splash=${has}`);
  if (!has) break;
  await page.waitForTimeout(500);
}
console.log(seen.join(' | '));

const banner = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('button')].map((b) => b.textContent?.trim()).filter((t) => t && t.length < 30);
  return { bannerVisible: !!document.evaluate("//*[contains(text(),'Consentimiento de Cookies')]", document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue, botones: btns.slice(0, 12) };
});
console.log('banner:', JSON.stringify(banner));
await browser.close();
