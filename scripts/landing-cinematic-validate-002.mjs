/**
 * ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-002 — revalidación post-reparación — VALIDACIÓN VISUAL (FASE 7).
 * ============================================================================
 * Recorre los 5 viewports de la misión (360/390/768/1024/1440) y verifica:
 *   · Splash numérico: presente en 1ª carga, OMITIDO en recarga de la misma
 *     sesión (sessionStorage), OMITIDO con prefers-reduced-motion, saltable
 *     con tecla.
 *   · Sin desbordamiento horizontal (scrollWidth ≤ innerWidth + tolerancia).
 *   · Sin errores de consola (filter de errores graves).
 *   · Capturas: splash / hero / scroll medio / final (evidencias para el PR).
 *   · Reduced-motion: composición estática VISIBLE y sin splash.
 * Uso: bun scripts/landing-cinematic-validate-002.mjs
 * ============================================================================
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'fs';

const OUT = 'docs/audits/adnegocio-landing-cinematic-experience-002/evidencias/fase7-reparacion';
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: '360', width: 360, height: 740, mobile: true },
  { name: '390', width: 390, height: 844, mobile: true },
  { name: '768', width: 768, height: 1024, mobile: false },
  { name: '1024', width: 1024, height: 768, mobile: false },
  { name: '1440', width: 1440, height: 900, mobile: false },
];

const report = [];
const consoleErrors = [];

async function openFirstVisit(page) {
  await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1150); // CostProLoader 650ms + inicio del conteo
  await page.screenshot({ path: `${OUT}/splash-${page._vp}.png`, timeout: 30000 }).catch(() => {});
}

const browser = await chromium.launch();

for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 1,
    ...(vp.mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  page._vp = vp.name;
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon|sitemap|_next\/static.*404/i.test(msg.text())) {
      consoleErrors.push(`[${vp.name}] ${msg.text().slice(0, 160)}`);
    }
  });
  const row = { vp: vp.name, checks: {} };

  try {
    await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });

    // 1) Splash en primera visita — espera ACTIVA al selector (el chunk del
    //    landing compila on-demand en dev: el instante de montaje varía).
    const splashEl = await page
      .waitForSelector('[data-testid="adn-splash"]', { timeout: 9000 })
      .catch(() => null);
    row.checks.splashPrimeraVisita = splashEl !== null;
    if (splashEl) {
      await page.waitForTimeout(450); // pleno conteo
      await page.screenshot({ path: `${OUT}/splash-${vp.name}.png`, timeout: 30000 });
    }

    // 2) Hero tras la cascada (el splash debe desmontarse solo)
    const cerrado = await page
      .waitForSelector('[data-testid="adn-splash"]', { state: 'detached', timeout: 9000 })
      .then(() => true)
      .catch(() => false);
    row.checks.splashCerrado = cerrado;
    row.checks.stagePresente = (await page.locator('[data-testid="adn-hero-stage"]').count()) > 0;
    row.checks.ctasVisibles = (
      await page.getByTestId('hero-iniciar').isVisible() && await page.getByTestId('hero-conocer').isVisible()
    );
    await page.screenshot({ path: `${OUT}/hero-${vp.name}.png`, timeout: 30000 });

    // 3) Desbordamiento horizontal
    row.checks.sinOverflowX = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

    // 4) Scroll medio + final
    await page.evaluate(() => window.scrollTo(0, window.innerHeight * 1.8));
    await page.waitForTimeout(1100);
    await page.screenshot({ path: `${OUT}/mid-${vp.name}.png`, timeout: 30000 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(1100);
    await page.screenshot({ path: `${OUT}/end-${vp.name}.png`, timeout: 30000 });
    row.checks.llegoAlFinal = await page.evaluate(() => {
      const bottom = document.documentElement.scrollHeight - window.innerHeight - 40;
      return window.scrollY >= bottom;
    });

    // 5) Recarga en la MISMA sesión → splash OMITIDO
    //    (timeout 120s: el dev server on-demand de este contenedor de 2 vCPU
    //     puede tardar >60s en recargar tras 4 contextos previos — sonda
    //     probe-reload-1440.mjs midió 10.7s de DCL en aislado)
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForTimeout(1600);
    row.checks.splashOmitidoMismaSesion = (await page.locator('[data-testid="adn-splash"]').count()) === 0;
    await page.screenshot({ path: `${OUT}/recarga-${vp.name}.png`, timeout: 30000 });
  } catch (e) {
    row.error = e.message.split('\n')[0].slice(0, 140);
  }
  report.push(row);
  await ctx.close();
}

/* ── Reduced-motion: sin splash, composición estática visible ── */
{
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  const page = await ctx.newPage();
  const row = { vp: '1440-reduced', checks: {} };
  try {
    await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2200);
    row.checks.splashOmitido = (await page.locator('[data-testid="adn-splash"]').count()) === 0;
    row.checks.ctasVisibles = await page.getByTestId('hero-iniciar').isVisible();
    row.checks.sinOverflowX = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    await page.screenshot({ path: `${OUT}/reduced-motion-1440.png`, timeout: 30000 });
  } catch (e) {
    row.error = e.message.split('\n')[0].slice(0, 140);
  }
  report.push(row);
  await ctx.close();
}

/* ── Salto con tecla durante el splash ── */
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const row = { vp: '1440-skip', checks: {} };
  try {
    await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    const splashEl = await page
      .waitForSelector('[data-testid="adn-splash"]', { timeout: 9000 })
      .catch(() => null);
    row.checks.splashAntesDeTecla = splashEl !== null;
    await page.keyboard.press('Escape');
    const cerrado = await page
      .waitForSelector('[data-testid="adn-splash"]', { state: 'detached', timeout: 2500 })
      .then(() => true)
      .catch(() => false);
    row.checks.splashCerradoAlTeclear = cerrado;
    row.checks.ctaClicableTrasSalto = await page.getByTestId('hero-iniciar').isVisible();
  } catch (e) {
    row.error = e.message.split('\n')[0].slice(0, 140);
  }
  report.push(row);
  await ctx.close();
}

await browser.close();

writeFileSync(`${OUT}/validacion-fase7-reparacion.json`, JSON.stringify({ report, consoleErrors }, null, 2));
console.log(JSON.stringify({ report, consoleErrors: consoleErrors.slice(0, 6) }, null, 1));
