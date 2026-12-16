/**
 * ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 — validación visual + evidencias.
 * ============================================================================
 * Uso: bun scripts/landing-cinematic-validate-003.mjs <antes|despues>
 *
 * Recorre los 5 viewports de la misión (360/390/768/1024/1440) y verifica
 * (batería de 001/002 conservada + ampliaciones de 003):
 *   · Splash numérico: presente en 1ª carga, OMITIDO en recarga de sesión,
 *     OMITIDO con prefers-reduced-motion, saltable con tecla (Escape).
 *   · FASE 4 — CONTINUIDAD: puente visual splash→hero (data-adn-handoff)
 *     presente durante la salida del splash y retirado después (~2.4 s).
 *   · FASE 6 — MICROINTERACCIÓN: captura hover del CTA primario.
 *   · FASE 7 — TÁCTIL: tap en «Conocer» (390) desplaza a la 2ª presentación.
 *   · FASE 8 — RENDIMIENTO: muestreo de frames (FPS medio + frames largos
 *     >50 ms) durante la ventana splash→hero y en reposo del hero.
 *   · Sin desbordamiento horizontal · sin errores de consola graves.
 * Las capturas van a docs/audits/adnegocio-landing-cinematic-polish-003/
 * evidencias/<modo>/ (antes | despues).
 * ============================================================================
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'fs';

const MODE = process.argv[2] === 'antes' ? 'antes' : 'despues';
const OUT = `docs/audits/adnegocio-landing-cinematic-polish-003/evidencias/${MODE}`;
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

/* Muestreo de frames dentro de la página: FPS medio y nº de frames >50 ms.
   Función real (no string): Playwright serializa y la invoca con el arg. */
function perfProbe(ms) {
  return new Promise((resolve) => {
    let last = performance.now(); let frames = 0; let long = 0; const t0 = last;
    const tick = (now) => {
      const dt = now - last; last = now; frames++;
      if (dt > 50) long++;
      if (now - t0 < ms) requestAnimationFrame(tick); else resolve({ frames, fps: Math.round((frames / ms) * 1000), longFrames: long });
    };
    requestAnimationFrame(tick);
  });
}

const browser = await chromium.launch();

for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 1,
    ...(vp.mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon|sitemap|_next\/static.*404/i.test(msg.text())) {
      consoleErrors.push(`[${vp.name}] ${msg.text().slice(0, 160)}`);
    }
  });
  const row = { vp: vp.name, checks: {} };

  try {
    await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });

    // 1) Splash en primera visita (espera activa: el chunk compila on-demand)
    const splashEl = await page
      .waitForSelector('[data-testid="adn-splash"]', { timeout: 12000 })
      .catch(() => null);
    row.checks.splashPrimeraVisita = splashEl !== null;
    if (splashEl) {
      // Observador de la bandera INSTALADO INMEDIATAMENTE tras montar el splash
      // (antes de screenshots y probes — en dev la salida puede llegar en ~2.1 s
      // y un screenshot puede consumir varios segundos: instalar tarde lo pierde).
      await page.evaluate(() => {
        window.__handoffMo = new MutationObserver(() => {
          if (document.querySelector('[data-adn-handoff="1"]')) {
            document.documentElement.setAttribute('data-handoff-live', '1');
            window.__handoffMo.disconnect();
          }
        });
        window.__handoffMo.observe(document.documentElement, { childList: true, subtree: true });
      });
      await page.waitForTimeout(420); // pleno conteo
      await page.screenshot({ path: `${OUT}/splash-${vp.name}.png`, timeout: 30000 });

      // Rendimiento durante el conteo (solo en el modo "después", 1440/390)
      if (MODE === 'despues' && (vp.name === '1440' || vp.name === '390')) {
        row.checks.perfSplash = await page.evaluate(perfProbe, 1200);
      }

      // 2) Salida del splash: el puente de continuidad MONTA la capa al abrirse
      //    el barrido y la DESMONTA ~2.6 s después. La bandera en <html> (fijada
      //    por el observador anterior) es permanente — el check es inmune al
      //    desmontaje y a la latencia de screenshots.
      const handoffFlag = await page
        .waitForSelector('html[data-handoff-live="1"]', { timeout: 12000, state: 'attached' })
        .then(() => true)
        .catch(() => false);
      row.checks.handoffDuranteSalida = handoffFlag;
      if (handoffFlag) {
        await page.screenshot({ path: `${OUT}/splash-exit-${vp.name}.png`, timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(320); // pleno barrido + bloom del suelo
        await page.screenshot({ path: `${OUT}/splash-exit-mid-${vp.name}.png`, timeout: 30000 }).catch(() => {});
      }
      const cerrado = await page
        .waitForSelector('[data-testid="adn-splash"]', { state: 'detached', timeout: 9000 })
        .then(() => true)
        .catch(() => false);
      row.checks.splashCerrado = cerrado;
      // El puente debe retirarse solo (~2.6 s tras la salida)
      await page.waitForTimeout(2600);
      row.checks.handoffRetirado = (await page.locator('[data-adn-handoff="1"]').count()) === 0;
    }

    row.checks.stagePresente = (await page.locator('[data-testid="adn-hero-stage"]').count()) > 0;
    row.checks.ctasVisibles =
      (await page.getByTestId('hero-iniciar').isVisible()) && (await page.getByTestId('hero-conocer').isVisible());
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/hero-${vp.name}.png`, timeout: 30000 });

    // 3) Desbordamiento horizontal
    row.checks.sinOverflowX = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );

    // 4) Rendimiento en reposo del hero (modo "después", 1440/390)
    if (MODE === 'despues' && (vp.name === '1440' || vp.name === '390')) {
      row.checks.perfHeroReposo = await page.evaluate(perfProbe, 2000);
    }

    // 5) Microinteracción: hover del CTA primario (solo puntero fino)
    if (!vp.mobile) {
      await page.getByTestId('hero-iniciar').hover();
      await page.waitForTimeout(450);
      await page.screenshot({ path: `${OUT}/cta-hover-${vp.name}.png`, timeout: 30000 });
      row.checks.ctaHoverOk = await page.getByTestId('hero-iniciar').isVisible();
    }

    // 6) Scroll medio + final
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

    // 7) TÁCTIL (móvil): tap en «Conocer» → llega la 2ª presentación
    if (vp.name === '390') {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
      await page.waitForTimeout(1800);
      const antes = await page.evaluate(() => window.scrollY);
      await page.getByTestId('hero-conocer').tap();
      await page.waitForTimeout(1600);
      const despues = await page.evaluate(() => window.scrollY);
      row.checks.tapConocerDesplaza = despues > antes + 40;
    }

    // 8) Recarga en la MISMA sesión → splash OMITIDO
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const row = { vp: '1440-reduced', checks: {} };
  try {
    await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2200);
    row.checks.splashOmitido = (await page.locator('[data-testid="adn-splash"]').count()) === 0;
    row.checks.handoffAusente = (await page.locator('[data-adn-handoff="1"]').count()) === 0;
    row.checks.ctasVisibles = await page.getByTestId('hero-iniciar').isVisible();
    row.checks.sinOverflowX = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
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
      .waitForSelector('[data-testid="adn-splash"]', { timeout: 12000 })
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
writeFileSync(`${OUT}/validacion-fase9-${MODE}.json`, JSON.stringify({ mode: MODE, report, consoleErrors }, null, 2));
const fails = [];
for (const r of report) {
  for (const [k, v] of Object.entries(r.checks || {})) if (v === false) fails.push(`${r.vp}.${k}`);
}
console.log(`MODO=${MODE} · fallos: ${fails.length ? fails.join(', ') : 'NINGUNO'}`);
console.log(`consoleErrors: ${consoleErrors.length}`);
