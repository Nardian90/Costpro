#!/usr/bin/env node
/**
 * landing-portal-captures.mjs — ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003
 * ============================================================================
 * Capturas BEFORE/AFTER del viaje «EL MEDALLÓN → LA APROXIMACIÓN → LA
 * INMERSIÓN → EL PORTAL (PUFF) → LA SIGUIENTE ESCENA».
 *
 * Estados por viewport (misión §B4):
 *   · 1440×900 (cine): medallón inicial, aproximación 33%, primer plano,
 *     inmersión (pre-flash), PUFF (pico real del destello), siguiente escena
 *     (reposo escena 1) y scroll INVERSO de vuelta al medallón.
 *   · 1024×640 (cine): hero + PUFF (pico).
 *   · 768×1024 (flujo): hero, aproximación, cruce, problema.
 *   · 390×844 y 360×740 (flujo): hero, aproximación, cruce, problema.
 *   · Reduced-motion 1440: composición estática (hero).
 *   · Splash de 1ª visita en desktop (paso, sesión limpia).
 *
 * Uso: node scripts/landing-portal-captures.mjs antes|despues [outDir]
 * Requiere servidor en localhost:3000 ya corriendo.
 * ============================================================================
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const phase = process.argv[2] ?? 'antes';
const outDir = process.argv[3] ?? `docs/audits/adnegocio-landing-portal-experience-003/evidencias/${phase}`;
mkdirSync(outDir, { recursive: true });

const BASE = 'http://localhost:3000';
const shot = (page, name) => page.screenshot({ path: resolve(outDir, `${phase}-${name}.png`) });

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

/* Inmersión: rueda continua y disparo cuando el medallón ocupa la pantalla
   (scale > umbral leído del motion.div que envuelve .adn-coin-float) PERO
   antes del destello — el primer plano del metal. */
const gestureImmersionShot = async (page, name) => {
  let done = false;
  for (let i = 0; i < 70 && !done; i++) {
    await page.mouse.wheel(0, 26);
    await page.waitForTimeout(20);
    const probe = await page.evaluate(() => {
      const float = document.querySelector('[data-testid="adn-coin"] .adn-coin-float');
      const holder = float ? float.parentElement : null; // motion.div (scale/y/opacity/filter)
      const t = holder ? getComputedStyle(holder).transform : 'none';
      const m = t.match(/matrix\(([^)]+)\)/);
      const s = m ? parseFloat(m[1].split(',')[0]) : 1;
      const puffs = [...document.querySelectorAll('[data-testid="adn-puff"]')];
      const cine = puffs.find((p) => getComputedStyle(p).position === 'fixed');
      const f = cine ? cine.children[1] : null;
      const flash = f ? parseFloat(getComputedStyle(f).opacity) : 0;
      return { s, flash };
    });
    if (probe && probe.s > 1.8 && probe.flash < 0.15) done = true;
  }
  await shot(page, name);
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
      shotPromise = shot(page, name);
    }
  }
  if (shotPromise) await shotPromise;
  else await shot(page, name);
};

const resetScroll = async (page) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(900);
};

const splashSettle = async (page, { withSplash = false } = {}) => {
  if (!withSplash) {
    await page.addInitScript(() => {
      try { window.sessionStorage.setItem('adn-cine-splash-1', '1'); } catch {}
    });
  }
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForSelector('#landing-root', { timeout: 30000 });
  await page.waitForTimeout(1200);
  const attached = withSplash
    ? await page.waitForSelector('.adn-splash', { state: 'attached', timeout: 20000 }).then(() => true).catch(() => false)
    : await page.waitForSelector('.adn-splash', { state: 'attached', timeout: 2500 }).then(() => true).catch(() => false);
  if (withSplash && attached) {
    await page.waitForTimeout(1050);
    await shot(page, 'splash');
  }
  if (attached) {
    await page.waitForSelector('.adn-splash', { state: 'detached', timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(1200);
  }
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

const desktop = async (w, h, tag) => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await splashSettle(page, { withSplash: tag === '1440' });
  await shot(page, `hero-${tag}`);

  const vh = await page.evaluate(() => window.innerHeight);
  const pos1 = await page.evaluate(() => window.__cinemaSceneScrollY?.(1) ?? vh);

  // A. Medallón en reposo (ya capturado) · B. Aproximación 33%.
  await resetScroll(page);
  await gestureShot(page, 0.33, `aprox-33-${tag}`);
  // C. Inmersión (primer plano del metal, pre-flash).
  await resetScroll(page);
  await gestureImmersionShot(page, `inmersion-${tag}`);
  // D. PUFF (pico del destello).
  await resetScroll(page);
  await gestureFlashShot(page, `puff-${tag}`);
  // E. Siguiente presentación en reposo.
  await page.evaluate((y) => window.scrollTo(0, y), pos1);
  await page.waitForTimeout(1400);
  await shot(page, `siguiente-${tag}`);
  // Scroll INVERSO de vuelta al medallón (reversibilidad del viaje).
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(1200);
  await shot(page, `inverso-hero-${tag}`);

  await ctx.close();
  await browser.close();
};

const flow = async (w, h, tag) => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: tag === '360' ? 2 : 1,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  await splashSettle(page);
  await shot(page, `hero-${tag}`);
  const vh = await page.evaluate(() => window.innerHeight);
  await page.evaluate((y) => window.scrollTo(0, y), Math.round(vh * 0.35));
  await page.waitForTimeout(350);
  await shot(page, `aprox-${tag}`);
  await page.evaluate((y) => window.scrollTo(0, y), Math.round(vh * 0.61));
  await page.waitForTimeout(300);
  await shot(page, `puff-flujo-${tag}`);
  const problema = await page.evaluate(() => {
    const el = document.getElementById('segunda-presentacion');
    return el ? el.getBoundingClientRect().top + window.scrollY : window.scrollY + 800;
  });
  await page.evaluate((y) => window.scrollTo(0, y), Math.round(problema));
  await page.waitForTimeout(800);
  await shot(page, `siguiente-${tag}`);
  await ctx.close();
  await browser.close();
};

const reduced = async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await splashSettle(page);
  await shot(page, 'reduced-hero');
  await ctx.close();
  await browser.close();
};

await desktop(1440, 900, '1440');
await desktop(1024, 640, '1024');
await flow(768, 1024, '768');
await flow(390, 844, '390');
await flow(360, 740, '360');
await reduced();
console.log(`OK capturas ${phase} → ${outDir}`);
