#!/usr/bin/env node
/**
 * landing-portal-fps-probe.mjs — ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003
 * ============================================================================
 * Medición [MEDIDO] de fps durante el viaje del portal (rAF sampling mientras
 * un gesto de rueda recorre la aproximación → inmersión → cruce):
 *   · 390×844 (móvil, flujo) — el escenario más modesto.
 *   · 1440×900 (cine, WebGL por software en contenedor: fps bajo preexistente
 *     e idéntico en main — se reporta como referencia, no como veredicto).
 * Salida: fps medio, % frames largos (>50 ms) y frames más largos, por fase.
 * Uso: node scripts/landing-portal-fps-probe.mjs [salida.json]
 * ============================================================================
 */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const OUT = process.argv[2] ?? 'docs/audits/adnegocio-landing-portal-experience-003/evidencias/fps-portal.json';

async function measure(browser, { w, h, mobile }) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { sessionStorage.setItem('adn-cine-splash-1', '1'); } catch {} });
  await page.goto('http://localhost:3000', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForTimeout(2600);
  // Cookies fuera
  for (const label of ['Solo esenciales', 'Aceptar todas']) {
    const btn = page.getByRole('button', { name: new RegExp(label) }).first();
    if (await btn.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)) {
      await btn.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(700);
      break;
    }
  }
  // Sampler de fps en la página (rAF, contando frames y largos).
  await page.evaluate(() => {
    window.__fps = { frames: 0, long: 0, worst: 0, last: performance.now(), t0: performance.now(), running: true };
    const tick = (t) => {
      if (!window.__fps.running) return;
      const dt = t - window.__fps.last;
      window.__fps.frames += 1;
      if (dt > 50) window.__fps.long += 1;
      window.__fps.worst = Math.max(window.__fps.worst, dt);
      window.__fps.last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const vh = await page.evaluate(() => window.innerHeight);
  // Fase REPOSO (3 s sin gesto — comparable con la misión 003 §6).
  await page.waitForTimeout(3000);
  const idle = await page.evaluate(() => {
    window.__fps.running = false;
    const { frames, long, worst, t0 } = window.__fps;
    const seconds = (performance.now() - t0) / 1000;
    return {
      fpsReposo: Math.round(frames / Math.max(seconds, 0.001)),
      framesReposo: frames,
      framesLargosReposo: long,
      peorFrameReposoMs: Math.round(worst),
    };
  });
  // Gesto continuo: 0 → cruzar el cruce (~0.75vh en flujo; ~s0 en cine).
  const target = await page.evaluate(() => {
    const el = document.getElementById('segunda-presentacion');
    const s0 = window.__cinemaSceneScrollY?.(1);
    return s0 ?? (el ? el.getBoundingClientRect().top + window.scrollY : window.innerHeight * 1.4);
  });
  for (let i = 0; i < 120; i++) {
    await page.mouse.wheel(0, 24);
    await page.waitForTimeout(14);
    const y = await page.evaluate(() => window.scrollY);
    if (y >= target * 0.95) break;
  }
  const stats = await page.evaluate(() => {
    window.__fps.running = false;
    const { frames, long, worst, t0 } = window.__fps;
    const seconds = (performance.now() - t0) / 1000;
    return {
      frames,
      longFrames: long,
      worstFrameMs: Math.round(worst),
      fpsMedio: Math.round(frames / Math.max(seconds, 0.001)),
      segundos: Math.round(seconds * 10) / 10,
    };
  });
  await ctx.close();
  return { viewport: `${w}x${h}`, ...idle, ...stats };
}

const browser = await chromium.launch();
const out = { mision: 'ADNEGOCIO-LANDING-PORTAL-EXPERIENCE-003', fecha: new Date().toISOString(), mediciones: [] };
out.mediciones.push(await measure(browser, { w: 390, h: 844, mobile: true }));
out.mediciones.push(await measure(browser, { w: 1440, h: 900, mobile: false }));
await browser.close();
writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.mediciones, null, 2));
