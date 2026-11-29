// Capturas del Panel de Control (INICIO) — read-only, evidencia ANTES/DESPUÉS del PR #1751.
// Captura el contenido interno con scroll por pasos (el terminal hace scroll interno).
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const SUFFIX = process.argv[2] || 'captura';
const BASE = 'http://localhost:3000';
const OUT = `/home/z/my-project/download/pr1751-evidencia/${SUFFIX}`;
const EMAIL = 'admin@costpro.com';
const PASSWORD = process.env.COSTPRO_E2E_PASSWORD || 'Costpro-Mision14-15Oct-2026!';
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ baseURL: BASE, timezoneId: 'America/Havana', locale: 'es-CU', viewport: { width: 1440, height: 1000 } });
const page = await ctx.newPage();

await page.goto(`${BASE}/?login=1`, { waitUntil: 'domcontentloaded', timeout: 120000 });
await page.locator('input[type="email"]').first().waitFor({ state: 'visible', timeout: 30000 });
await page.locator('input[type="email"]').first().fill(EMAIL);
await page.locator('input[type="password"]').first().fill(PASSWORD);
try { await page.getByRole('button', { name: /aceptar|accept/i }).first().click({ timeout: 2500 }); } catch {}
await page.locator('button[type="submit"], button:has-text("Iniciar")').first().click();
await page.waitForTimeout(8000);
// Cerrar diálogos de tasas y cookies
for (let i = 0; i < 3; i++) {
  const btn = page.getByRole('button', { name: /Continuar sin confirmar/i }).first();
  if (!(await btn.isVisible().catch(() => false))) break;
  await btn.click().catch(() => {});
  await page.waitForTimeout(600);
}
const cookies = page.getByRole('button', { name: /Solo esenciales/i }).first();
if (await cookies.isVisible().catch(() => false)) { await cookies.click().catch(() => {}); await page.waitForTimeout(600); }
await page.waitForTimeout(3500);

// Scroll interno por pasos (contenedor terminal-content) capturando cada tramo
const pasos = 5;
for (let i = 0; i < pasos; i++) {
  await page.evaluate((k) => {
    const el = document.querySelector('.terminal-content') || document.scrollingElement;
    if (el) el.scrollTo({ top: k * 700, behavior: 'instant' });
    window.scrollTo({ top: k * 700, behavior: 'instant' });
  }, i);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/paso-${i}.png`, fullPage: false });
}
// ¿Está la tarjeta del dólar informal (fx-card)?
const fx = await page.getByTestId('fx-card').first().isVisible().catch(() => false);
const fxEnPagina = fx ? 'visible tras scroll' : 'NO visible en el panel';
console.log(`fx-card: ${fxEnPagina}`);
fs.writeFileSync(`${OUT}/fx-card.txt`, fxEnPagina);
console.log(`Capturas en ${OUT}`);
await browser.close();
