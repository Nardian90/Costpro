/**
 * landing-lighting-capture.mts — Arnés de evidencia para CINEMATIC SCROLL & LIGHTING REFINEMENT 001.
 *
 * Captura la secuencia hero→problema del landing (cine escritorio + flujo móvil)
 * en pasos regulares de scroll, EN AMBOS SENTIDOS (ida y vuelta), y en
 * reduced-motion. Genera PNG + manifest.json por corrida.
 *
 * Uso: bun scripts/landing-lighting-capture.mts --out <dir> --url http://localhost:3000 [--quick]
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (k: string, d?: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const OUT = arg('--out', '/tmp/landing-capture');
const URL_BASE = arg('--url', 'http://localhost:3000');
const QUICK = args.includes('--quick');

mkdirSync(OUT, { recursive: true });
const manifest: Record<string, unknown> = { url: URL_BASE, out: OUT, startedAt: new Date().toISOString(), passes: [] };

const raf = (page: import('@playwright/test').Page) =>
  page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

async function settle(page: import('@playwright/test').Page, ms = 90) {
  await raf(page);
  await page.waitForTimeout(ms);
}

async function openAndWarm(page: import('@playwright/test').Page, mode: 'cine' | 'flow') {
  await page.goto(URL_BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(300);
  // Esperar la retirada del loader de marca (auto-despide) sin bloquear si no existe.
  await page.waitForSelector('[data-testid="splash-loader"]', { state: 'detached', timeout: 20000 }).catch(() => {});
  await page.waitForSelector('[data-testid="adn-coin"]', { timeout: 20000 });
  // Firmar el banner de cookies para que no tape la escena en la evidencia.
  await page.getByText('Solo esenciales', { exact: true }).click({ timeout: 4000 }).catch(() => {});
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready.catch(() => {}));
  if (mode === 'cine') {
    await page.waitForSelector('#cinema-stage', { timeout: 15000 });
  }
  await settle(page, 250);
  // Warm-up: una pasada abajo y vuelta arriba (carga perezosa, ScrollTrigger refresh).
  const maxY = mode === 'cine' ? 1000 : 1400;
  await page.evaluate((y) => window.scrollTo(0, y), maxY);
  await settle(page, 200);
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page, 350);
}

async function capturePass(
  page: import('@playwright/test').Page,
  dir: string,
  prefix: string,
  ys: number[],
) {
  mkdirSync(dir, { recursive: true });
  const files: Array<{ y: number; file: string }> = [];
  for (const y of ys) {
    await page.evaluate((v) => window.scrollTo(0, v), y);
    await settle(page, y === 0 ? 250 : 90);
    const file = `${prefix}-y${String(y).padStart(5, '0')}.png`;
    await page.screenshot({ path: resolve(dir, file), type: 'png' });
    files.push({ y, file });
  }
  return files;
}

const stepOf = (mode: 'cine' | 'flow', quick: boolean) =>
  mode === 'cine' ? (quick ? 40 : 25) : (quick ? 80 : 50);
const endOf = (mode: 'cine' | 'flow') => (mode === 'cine' ? 920 : 1400);
const ysFor = (mode: 'cine' | 'flow', quick: boolean) => {
  const step = stepOf(mode, quick);
  const end = endOf(mode);
  const ys: number[] = [];
  for (let y = 0; y <= end; y += step) ys.push(y);
  if (ys[ys.length - 1] !== end) ys.push(end);
  return ys;
};

async function runPass(
  browser: import('@playwright/test').Browser,
  opts: { name: string; mode: 'cine' | 'flow'; reduced?: boolean; mobile?: boolean; quick?: boolean },
) {
  const ctx = await browser.newContext({
    viewport: opts.mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 },
    deviceScaleFactor: 1,
    reducedMotion: opts.reduced ? 'reduce' : 'no-preference',
  });
  const page = await ctx.newPage();
  const consoleErrors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => consoleErrors.push(`PAGEERROR ${String(e).slice(0, 200)}`));

  await page.addInitScript(() => {
    try { window.sessionStorage.setItem('adn-cine-splash-1', '1'); } catch {}
  });

  await openAndWarm(page, opts.mode);

  const dir = resolve(OUT, opts.name);
  const ys = ysFor(opts.mode, !!opts.quick);
  const fwd = await capturePass(page, dir, 'fwd', ys);
  // Vuelta: desde el final de vuelta a 0 (rebobinado completo del cruce).
  const rev = await capturePass(page, dir, 'rev', [...ys].reverse());

  // Sonda de estado en reduced-motion: las capas del cruce no deben existir.
  let puffPresent: boolean | null = null;
  if (opts.reduced) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.round(endOf(opts.mode) * 0.42));
    await settle(page, 200);
    puffPresent = await page.locator('[data-testid="adn-puff"]').count() > 0;
  }
  const cineActive = opts.mode === 'cine'
    ? await page.evaluate(() => !!document.querySelector('#cinema-stage'))
    : null;

  manifest.passes.push({
    name: opts.name, mode: opts.mode, reduced: !!opts.reduced, mobile: !!opts.mobile,
    frames: { fwd, rev }, consoleErrors: consoleErrors.slice(0, 20),
    reducedPuffPresent: puffPresent, cineActive,
  });
  await ctx.close();
  console.log(`[pass] ${opts.name}: ${fwd.length} frames ida + ${rev.length} vuelta — errores consola: ${consoleErrors.length}`);
}

const browser = await chromium.launch();
try {
  await runPass(browser, { name: 'cine-escritorio', mode: 'cine', quick: QUICK });
  await runPass(browser, { name: 'flujo-movil', mode: 'flow', mobile: true, quick: QUICK });
  await runPass(browser, { name: 'reduced-motion', mode: 'flow', reduced: true, quick: true });
} finally {
  await browser.close();
  writeFileSync(resolve(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('manifest:', resolve(OUT, 'manifest.json'));
}
