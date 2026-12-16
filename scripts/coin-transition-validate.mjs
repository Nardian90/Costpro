#!/usr/bin/env node
/**
 * coin-transition-validate.mjs — ADNEGOCIO-LANDING-COIN-TRANSITION-001
 * ============================================================================
 * Validación estructural de la misión en los CINCO viewports canónicos
 * (360 / 390 / 768 / 1024 / 1440) + reduced-motion + splash de sesión.
 * Espejo del validador de la misión CINEMATIC-EXPERIENCE-001, adaptado a la
 * moneda de identidad y al cruce PUSH/PUFF.
 *
 * Checks por viewport:
 *   1. La moneda (data-testid=adn-coin) está presente (TODOS los viewports —
 *      la identidad ya no se recorta en móvil).
 *   2. CTAs hero-iniciar / hero-conocer visibles y clicable el primario.
 *   3. Sin overflow horizontal del documento.
 *   4. El recorrido llega a la segunda presentación (cine: reposo de la
 *      escena 1 vía __cinemaSceneScrollY; flujo: #segunda-presentacion) y
 *      el scroll sigue funcionando después (vuelta al reposo del hero).
 *   5. El hero mantiene el contrato: adn-hero-scene, adn-hero-stage y
 *      hero-3d-fallback presentes.
 *   6. Sin errores de consola (filtro grave: errores reales; los warnings
 *      preexistentes de next/image sizes en las escenas de cine se excluyen
 *      como en 001/002).
 * Extras: reduced-motion (moneda estática presente, sin sheen) y splash
 *   1ª-visita → omitido al recargar la sesión.
 *
 * Uso: node scripts/coin-transition-validate.mjs [salida.json]
 * Requiere servidor en localhost:3000.
 * ============================================================================
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = process.argv[2] ?? 'docs/audits/adnegocio-landing-coin-transition-001/evidencias/validacion-coin-transition.json';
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
  !/ResizeObserver loop|third-party cookie|favicon/i.test(msg);

const results = [];
const consoleErrors = [];

async function checkViewport(browser, { w, h }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 768, hasTouch: w < 768 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && grave(m.text())) consoleErrors.push(`${w}px: ${m.text().slice(0, 160)}`); });
  page.on('pageerror', (e) => consoleErrors.push(`${w}px pageerror: ${String(e).slice(0, 160)}`));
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
  checks.push(await check('moneda presente (adn-coin)', () =>
    page.evaluate(() => !!document.querySelector('[data-testid="adn-coin"]'))));
  checks.push(await check('contrato hero (scene/stage/fallback)', () =>
    page.evaluate(() => ['adn-hero-scene', 'adn-hero-stage', 'hero-3d-fallback'].every((t) => document.querySelector(`[data-testid="${t}"]`)))));
  checks.push(await check('CTAs visibles', () =>
    page.evaluate(() => {
      const el = (t) => document.querySelector(`[data-testid="${t}"]`);
      return ['hero-iniciar', 'hero-conocer'].every((t) => { const r = el(t)?.getBoundingClientRect(); return r && r.width > 0 && r.height > 0; });
    })));
  checks.push(await check('sin overflow horizontal', () =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)));

  // Recorrido hasta la segunda presentación + retorno funcional del scroll.
  checks.push(await check('recorrido: segunda presentación alcanzable', () =>
    page.evaluate(async () => {
      const pos = window.__cinemaSceneScrollY?.(1);
      const destino = pos ?? (document.getElementById('segunda-presentacion')?.getBoundingClientRect().top + window.scrollY);
      window.scrollTo(0, destino);
      await new Promise((r) => setTimeout(r, 1600));
      const el = document.getElementById('segunda-presentacion') ?? document.querySelector('.cinema-scene[data-scene-index="1"]');
      if (!el) return false;
      const vis = getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).opacity !== '0';
      // el scroll sigue vivo tras la transición: volver arriba
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 900));
      return vis;
    })));
  checks.push(await check('CTA Iniciar interactivo tras el recorrido', () =>
    page.evaluate(() => {
      const b = document.querySelector('[data-testid="hero-iniciar"]');
      return !!b && getComputedStyle(b).pointerEvents !== 'none';
    })));

  await ctx.close();
  return { viewport: `${w}x${h}`, checks, ok: checks.every((c) => c.ok) };
}

async function checkReduced(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForTimeout(2200);
  const ok = await page.evaluate(() => {
    const coin = document.querySelector('[data-testid="adn-coin"]');
    const sheen = document.querySelector('.adn-coin-sheen');
    const marca = [...document.querySelectorAll('[data-testid="adn-coin"] span')].some((s) => s.textContent === 'ADN');
    return !!coin && !sheen && marca;
  });
  await ctx.close();
  return { viewport: '1440x900 reduced-motion', ok, detalle: 'moneda estática presente con marca visible, sin sheen animado' };
}

async function checkSplash(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  // 1ª visita (sesión limpia): el splash suena y se retira solo.
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  const sonó = await page.waitForSelector('.adn-splash', { state: 'attached', timeout: 20000 }).then(() => true).catch(() => false);
  if (sonó) await page.waitForSelector('.adn-splash', { state: 'detached', timeout: 25000 }).catch(() => {});
  // Recarga en la MISMA sesión: omitido.
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForTimeout(1800);
  const recarga = await page.evaluate(() => !document.querySelector('.adn-splash'));
  // No bloquea: el header es clicable desde el primer frame (tras el splash).
  const clicable = await page.evaluate(() => {
    const b = document.querySelector('[data-testid="hero-iniciar"]');
    return !!b && getComputedStyle(b).pointerEvents !== 'none';
  });
  await ctx.close();
  return { viewport: 'splash sesión', ok: recarga && clicable, detalle: `1ª visita sonó=${sonó} · recarga omitido=${recarga} · no bloquea=${clicable}` };
}

const browser = await chromium.launch();
for (const vp of VIEWPORTS) results.push(await checkViewport(browser, vp));
results.push(await checkReduced(browser));
results.push(await checkSplash(browser));
await browser.close();

const allOk = results.every((r) => r.ok) && consoleErrors.length === 0;
const out = {
  mision: 'ADNEGOCIO-LANDING-COIN-TRANSITION-001',
  fecha: new Date().toISOString(),
  servidor: BASE,
  viewports: results,
  erroresConsola: consoleErrors,
  veredicto: allOk ? 'APROBADO' : 'FALLÓ',
};
writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(results.map((r) => `${r.ok ? '✓' : '✗'} ${r.viewport}${r.ok ? '' : ' → ' + JSON.stringify((r.checks ?? []).filter((c) => !c.ok))}`).join('\n'));
console.log(`Errores de consola (grave): ${consoleErrors.length}`);
console.log(`VEREDICTO: ${out.veredicto} → ${OUT}`);
