/**
 * Sonda focalizada: recarga a 1440 tras scroll total — ¿dónde se cuelga?
 * Mide fases de la recarga y estado del servidor. Solo diagnóstico local.
 */
import { chromium } from '@playwright/test';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
log('goto inicial DCL');
const splash = await page.waitForSelector('[data-testid="adn-splash"]', { timeout: 9000 }).catch(() => null);
log(`splash: ${splash ? 'visto' : 'no visto'}`);
await page.waitForSelector('[data-testid="adn-splash"]', { state: 'detached', timeout: 9000 }).catch(() => {});
log('splash desmontado');
await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
await page.waitForTimeout(1100);
log(`scroll al final: scrollY=${await page.evaluate(() => Math.round(window.scrollY))}`);

const t1 = Date.now();
try {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
  log(`reload DCL completado en ${((Date.now() - t1) / 1000).toFixed(1)}s`);
} catch (e) {
  log(`reload FALLO: ${e.message.split('\n')[0]}`);
}
const splash2 = await page.locator('[data-testid="adn-splash"]').count();
log(`splash tras recarga (omisión esperada): ${splash2 === 0 ? 'OMITIDO ✓' : `presente (${splash2})`}`);
const ctas = await page.getByTestId('hero-iniciar').isVisible().catch(() => false);
log(`CTA visible tras recarga: ${ctas}`);
await browser.close();
