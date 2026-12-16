#!/usr/bin/env node
/**
 * coin-transition-captures.mjs — ADNEGOCIO-LANDING-COIN-TRANSITION-001
 * ============================================================================
 * Capturas BEFORE/AFTER del recorrido hero→segunda presentación.
 *
 * Escritorio 1440×900 (modo cine): reposo del hero (scroll 0) + aproximación
 * (33% del primer tramo) + transición (66%) + reposo de la segunda
 * presentación (posición exacta via __cinemaSceneScrollY(1)).
 * Móvil 390×844 (modo flujo): 0 / 0.5vh / 1vh / problema.
 * Extras: splash en vuelo (sesión limpia) y reduced-motion.
 *
 * Uso: node scripts/coin-transition-captures.mjs antes|despues [outDir]
 * Requiere servidor en localhost:3000 ya corriendo.
 * ============================================================================
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const phase = process.argv[2] ?? 'antes';
const outDir = process.argv[3] ?? `docs/audits/adnegocio-landing-coin-transition-001/evidencias/${phase}`;
mkdirSync(outDir, { recursive: true });

const BASE = 'http://localhost:3000';
const shot = (page, name) => page.screenshot({ path: resolve(outDir, `${phase}-${name}.png`) });

/* Captura de estados INTERMEDIOS del escenario (cine): el snap direccional
   de GSAP re-anima el scroll tras el idle (delay 60 ms) — un estado
   intermedio solo existe DURANTE el gesto. Rueda continua + disparo del
   screenshot en el instante detectado (el frame se toma al invocar). */
const gestureShot = async (page, frac, name) => {
  const target = await page.evaluate((f) => window.innerHeight * f, frac);
  let y = await page.evaluate(() => window.scrollY);
  while (y < target - 14) {
    await page.mouse.wheel(0, 26);
    await page.waitForTimeout(24);
    y = await page.evaluate(() => window.scrollY);
  }
  await shot(page, name);
  return page.evaluate(() => window.scrollY / window.innerHeight);
};

/* El PUSH/PUFF: rueda continua y disparo del screenshot cuando el destello
   del overlay cine supera el umbral — el frame corresponde al pico real. */
const gestureFlashShot = async (page, name) => {
  let shotPromise = null;
  for (let i = 0; i < 80 && !shotPromise; i++) {
    await page.mouse.wheel(0, 26);
    await page.waitForTimeout(20);
    const flash = await page.evaluate(() => {
      const puffs = [...document.querySelectorAll('[data-testid="adn-puff"]')];
      const cine = puffs.find((p) => getComputedStyle(p).position === 'fixed');
      const f = cine?.children[1];
      return f ? parseFloat(getComputedStyle(f).opacity) : 0;
    });
    if (flash > 0.85) {
      shotPromise = shot(page, name); // el frame se captura AHORA
    }
  }
  if (shotPromise) await shotPromise;
  else await shot(page, name); // fallback: mejor evidencia disponible
};

/* Reset al reposo del hero y espera al asentamiento del snap (s0). */
const resetScroll = async (page) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(900);
};

const splashSettle = async (page, { withSplash = false } = {}) => {
  if (!withSplash) {
    // Sesión ya marcada: el splash no suena (una vez por sesión).
    await page.addInitScript(() => {
      try { window.sessionStorage.setItem('adn-cine-splash-1', '1'); } catch {}
    });
  }
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });

  // Espera a que el landing hidrate (el splash se monta en un useEffect de
  // cliente — antes de hidratar NO existe y una espera de 'detached' retorna vacía).
  await page.waitForSelector('#landing-root', { timeout: 30000 });
  await page.waitForTimeout(1200);

  // 1ª visita: el overlay aparece cuando el loader de marca libera — captura el
  // conteo en vuelo y espera su desmontaje REAL.
  const attached = withSplash
    ? await page.waitForSelector('.adn-splash', { state: 'attached', timeout: 20000 }).then(() => true).catch(() => false)
    : await page.waitForSelector('.adn-splash', { state: 'attached', timeout: 2500 }).then(() => true).catch(() => false);
  if (withSplash && attached) {
    await page.waitForTimeout(1050); // conteo en vuelo (~70-80%)
    await shot(page, 'splash');
  }
  if (attached) {
    await page.waitForSelector('.adn-splash', { state: 'detached', timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(1200); // asentamiento de la escena del hero
  }

  // Banner de cookies fuera para evidencia limpia (interacción real de UI).
  const dismissCookies = async () => {
    for (const label of ['Solo esenciales', 'Aceptar todas']) {
      const btn = page.getByRole('button', { name: new RegExp(label) }).first();
      const visible = await btn.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
      if (visible) {
        await btn.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(900);
      }
      const gone = !(await page.getByText('Consentimiento de Cookies').isVisible().catch(() => false));
      if (gone) return;
    }
  };
  await dismissCookies();
  await page.waitForTimeout(500);
};

const desktop = async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await splashSettle(page, { withSplash: true }); // 1ª visita: captura el splash de paso
  await shot(page, 'hero');

  const vh = await page.evaluate(() => window.innerHeight);
  // Modo cine: positions exactas de reposo publicadas por el escenario.
  const pos1 = await page.evaluate(() => window.__cinemaSceneScrollY?.(1) ?? vh);

  // Aproximación progresiva (33%) durante el gesto + el PUSH/PUFF detectando
  // el pico real del destello. Entre capturas: reset al reposo (el snap
  // direccional arrastra el scroll tras el idle — cada gesto parte de s0).
  await resetScroll(page);
  await gestureShot(page, 0.33, 'aprox-33');
  await resetScroll(page);
  await gestureFlashShot(page, 'cruce-puff');
  await resetScroll(page);
  await gestureShot(page, 0.66, 'transicion-66');

  // Reposo de la segunda presentación (snap completado).
  await page.evaluate((y) => window.scrollTo(0, y), pos1);
  await page.waitForTimeout(1400);
  await shot(page, 'problema');

  await ctx.close();
  await browser.close();
};

const mobile = async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  await splashSettle(page);
  await shot(page, 'hero-390');

  const vh = await window_vh(page);
  await page.evaluate((y) => window.scrollTo(0, y), Math.round(vh * 0.5));
  await page.waitForTimeout(350);
  await shot(page, 'mitad-390');

  // El cruce en flujo: el borde inferior del hero cruza el centro del viewport
  // en p≈0.52 (scroll ≈ 0.61vh con el spacer de 72px) — captura directa en el
  // pico del destello (el scroll nativo es determinista, sin snap).
  await page.evaluate((y) => window.scrollTo(0, y), Math.round(vh * 0.61));
  await page.waitForTimeout(300);
  await shot(page, 'cruce-390');

  const problema = await page.evaluate(() => {
    const el = document.getElementById('segunda-presentacion');
    return el ? el.getBoundingClientRect().top + window.scrollY : window.scrollY + 800;
  });
  await page.evaluate((y) => window.scrollTo(0, y), Math.round(problema));
  await page.waitForTimeout(800);
  await shot(page, 'problema-390');

  await ctx.close();
  await browser.close();
};

const reduced = async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  const page = await ctx.newPage();
  await splashSettle(page);
  await shot(page, 'reduced-hero');
  await ctx.close();
  await browser.close();
};

function window_vh(page) {
  return page.evaluate(() => window.innerHeight);
}

await desktop();
await mobile();
await reduced();
console.log(`OK capturas ${phase} → ${outDir}`);
