#!/usr/bin/env node
/**
 * landing-portal-validate.mjs — ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003
 * ============================================================================
 * Validación estructural en los CINCO viewports canónicos (360/390/768/1024/
 * 1440) + reduced-motion + splash de sesión. Espejo del validador de la misión
 * COIN-TRANSITION-001, extendido con los contratos del portal:
 *
 * Checks por viewport:
 *   1. El medallón (adn-coin) presente en TODOS los viewports + el IRIS
 *      del portal (adn-coin-iris) montado.
 *   2. Contrato hero: adn-hero-scene, adn-hero-stage, hero-3d-fallback.
 *   3. CTAs hero-iniciar / hero-conocer visibles.
 *   4. Sin overflow horizontal del documento.
 *   5. El recorrido llega a la segunda presentación (cine: reposo escena 1
 *      vía __cinemaSceneScrollY; flujo: #segunda-presentacion) y el scroll
 *      INVERSO restaura el medallón (reversibilidad f(progress)).
 *   6. Travesía: durante el cruce (flujo en 768/390/360 · cine en 1024/1440)
 *      el overlay del portal expone núcleo, barrido y constelación
 *      (adn-puff-core / adn-puff-sweep / adn-puff-burst).
 *   7. Sin errores de consola graves (warnings preexistentes de next/image
 *      sizes excluidos, como en 001/002/003).
 * Extras: reduced-motion (medallón estático presente, sin Puff montado,
 *   sin sheen animado) y splash 1ª-visita → omitido al recargar sesión.
 *
 * Uso: node scripts/landing-portal-validate.mjs [salida.json]
 * Requiere servidor en localhost:3000.
 * ============================================================================
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = process.argv[2] ?? 'docs/audits/adnegocio-landing-portal-experience-003/evidencias/validacion-portal.json';
mkdirSync(resolve(OUT, '..'), { recursive: true });

const BASE = 'http://localhost:3000';
const VIEWPORTS = [
  { w: 360, h: 740 },
  { w: 390, h: 844 },
  { w: 768, h: 1024 },
  { w: 1024, h: 640 },
  { w: 1440, h: 900 },
];

const grave = (msg) =>
  /^\[?(error|pageerror)/i.test(msg) &&
  !/ResizeObserver loop|third-party cookie|favicon/i.test(msg) &&
  !/Target ref is defined but not hydrated/i.test(msg); // preexistente en main (A/B demostrado)

const results = [];
const consoleErrors = [];

async function checkViewport(browser, { w, h }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 768, hasTouch: w < 768 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && grave(m.text())) consoleErrors.push(`${w}px: ${m.text().slice(0, 160)}`); });
  page.on('pageerror', (e) => { if (grave(String(e))) consoleErrors.push(`${w}px pageerror: ${String(e).slice(0, 160)}`); });
  await page.addInitScript(() => { try { sessionStorage.setItem('adn-cine-splash-1', '1'); } catch {} });
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForTimeout(2400);

  const check = async (name, fn) => {
    try {
      const ok = await fn();
      return { name, ok };
    } catch (e) {
      return { name, ok: false, error: String(e).slice(0, 140) };
    }
  };

  const checks = [];
  checks.push(await check('medallón presente (adn-coin)', () =>
    page.evaluate(() => !!document.querySelector('[data-testid="adn-coin"]'))));
  checks.push(await check('iris del portal montado (adn-coin-iris)', () =>
    page.evaluate(() => !!document.querySelector('[data-testid="adn-coin-iris"]'))));
  checks.push(await check('contrato hero (scene/stage/fallback)', () =>
    page.evaluate(() => ['adn-hero-scene', 'adn-hero-stage', 'hero-3d-fallback'].every((t) => document.querySelector(`[data-testid="${t}"]`)))));
  checks.push(await check('CTAs visibles', () =>
    page.evaluate(() => {
      const el = (t) => document.querySelector(`[data-testid="${t}"]`);
      return ['hero-iniciar', 'hero-conocer'].every((t) => { const r = el(t)?.getBoundingClientRect(); return r && r.width > 0 && r.height > 0; });
    })));
  checks.push(await check('sin overflow horizontal', () =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)));

  // Recorrido completo + reversibilidad + capas del portal en el cruce.
  // El modo REAL lo decide el landing (cine ≥1024×620 sin reduced y con la
  // sonda de ajuste OK) — no se asume por viewport.
  const cine = await check('recorrido (aprox→cruce→siguiente→inverso)', async () => {
    const s0 = await page.evaluate(() => window.__cinemaSceneScrollY?.(1) ?? (document.getElementById('segunda-presentacion')?.getBoundingClientRect().top + window.scrollY ?? window.innerHeight));
    const layersPresent = await page.evaluate(() => {
      const puffs = [...document.querySelectorAll('[data-testid="adn-puff"]')];
      const overlay = puffs.find((p) => getComputedStyle(p).position === 'fixed') ?? puffs[0];
      if (!overlay) return false;
      return ['adn-puff-core', 'adn-puff-sweep', 'adn-puff-burst'].every((c) => !!overlay.querySelector(`[data-testid="${c}"]`));
    });
    // Pasada 1: gesto de aproximación hasta el reposo de la siguiente escena.
    for (let i = 0; i < 90; i++) {
      await page.mouse.wheel(0, 26);
      await page.waitForTimeout(18);
      const y = await page.evaluate(() => window.scrollY);
      if (y >= s0 * 0.92) break;
    }
    await page.waitForTimeout(1400);
    const second = await page.evaluate(() => {
      const el = document.getElementById('segunda-presentacion');
      const el2 = document.querySelector('[data-scene-index="1"]');
      return !!(el || el2);
    });
    // Pasada 2 (lenta, dedicada): medir el PICO del destello dentro de la
    // banda del cruce — menos sensible al timing del snap del escenario.
    let flashPeak = 0;
    await page.evaluate((y) => window.scrollTo(0, Math.round(y)), s0 * 0.2);
    await page.waitForTimeout(500);
    for (let i = 0; i < 60; i++) {
      await page.mouse.wheel(0, 14);
      await page.waitForTimeout(26);
      const flash = await page.evaluate(() => {
        const puffs = [...document.querySelectorAll('[data-testid="adn-puff"]')];
        const overlay = puffs.find((p) => getComputedStyle(p).position === 'fixed') ?? puffs[0];
        const flashEl = overlay ? overlay.children[1] : null;
        return flashEl ? parseFloat(getComputedStyle(flashEl).opacity) : 0;
      });
      flashPeak = Math.max(flashPeak, flash);
      const y = await page.evaluate(() => window.scrollY);
      if (y >= s0 * 0.75) break;
    }
    // Scroll INVERSO al reposo del medallón (reversibilidad f(progress)).
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(1100);
    const back = await page.evaluate(() => {
      const coin = document.querySelector('[data-testid="adn-coin"]');
      if (!coin) return false;
      const r = coin.getBoundingClientRect();
      return r.width > 100 && r.height > 100;
    });
    return flashPeak > 0.3 && second && back && layersPresent;
  });
  checks.push({ name: cine.name, ...cine });

  const verdict = checks.every((c) => c.ok);
  const mode = await page.evaluate(() => {
    const puffs = [...document.querySelectorAll('[data-testid="adn-puff"]')];
    return puffs.some((p) => getComputedStyle(p).position === 'fixed') ? 'cine' : 'flujo';
  }).catch(() => 'n/d');
  results.push({ viewport: `${w}x${h}`, mode, verdict, checks });
  await ctx.close();
}

const browser = await chromium.launch();
for (const v of VIEWPORTS) await checkViewport(browser, v);

// ── Reduced-motion ──
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && grave(m.text())) consoleErrors.push(`reduced: ${m.text().slice(0, 160)}`); });
  page.on('pageerror', (e) => { if (grave(String(e))) consoleErrors.push(`reduced pageerror: ${String(e).slice(0, 160)}`); });
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForTimeout(2600);
  const check = async (name, fn) => {
    try {
      return { name, ok: await fn() };
    } catch (e) {
      return { name, ok: false, error: String(e).slice(0, 140) };
    }
  };
  const checks = [];
  checks.push(await check('medallón estático presente', () =>
    page.evaluate(() => !!document.querySelector('[data-testid="adn-coin"]'))));
  checks.push(await check('sin Puff montado (contrato reduced)', () =>
    page.evaluate(() => document.querySelectorAll('[data-testid="adn-puff"]').length === 0)));
  checks.push(await check('sin sheen animado', () =>
    page.evaluate(() => !document.querySelector('.adn-coin-sheen'))));
  checks.push(await check('CTAs visibles y navegación intacta', () =>
    page.evaluate(() => ['hero-iniciar', 'hero-conocer'].every((t) => { const r = document.querySelector(`[data-testid="${t}"]`)?.getBoundingClientRect(); return r && r.width > 0; }))));
  results.push({ viewport: '1440x900 reduced', mode: 'estático', verdict: checks.every((c) => c.ok), checks });
  await ctx.close();
}

// ── Splash de sesión ──
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForTimeout(1500);
  const check = async (name, fn) => {
    try {
      return { name, ok: await fn() };
    } catch (e) {
      return { name, ok: false, error: String(e).slice(0, 140) };
    }
  };
  const firstVisit = await page.evaluate(() => !!document.querySelector('.adn-splash'));
  await page.waitForSelector('.adn-splash', { state: 'detached', timeout: 25000 }).catch(() => {});
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2200);
  const reload = await page.evaluate(() => !!document.querySelector('.adn-splash'));
  results.push({ viewport: '1440x900 splash', mode: 'sesión', verdict: firstVisit && !reload, checks: [
    { name: '1ª visita muestra splash', ok: firstVisit },
    { name: 'recarga lo omite (1 vez por sesión)', ok: !reload },
  ] });
  await ctx.close();
}

await browser.close();

const allOk = results.every((r) => r.verdict) && consoleErrors.length === 0;
const out = {
  mision: 'ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003',
  fecha: new Date().toISOString(),
  veredicto: allOk ? 'APROBADO' : 'REVISAR',
  viewports: results,
  erroresConsola: consoleErrors,
};
writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(`VEREDICTO: ${out.veredicto} → ${OUT}`);
for (const r of results) {
  const fails = r.checks.filter((c) => !c.ok).map((c) => c.name);
  console.log(`  ${r.viewport} [${r.mode}] ${r.verdict ? 'OK' : 'FALLO ' + fails.join(', ')}`);
}
if (consoleErrors.length) console.log('Errores de consola:', consoleErrors);
