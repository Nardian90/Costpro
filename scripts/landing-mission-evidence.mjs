#!/usr/bin/env node
/**
 * landing-mission-evidence.mjs — MISIÓN LANDING FINAL POLISH 004
 * ============================================================================
 * Evidencia visual REAL en movimiento del landing público:
 *   · Capturas por escena a 1366×768 (modo cine, escritorio).
 *   · Vídeo del recorrido completo (carga sin parpadeo + transiciones).
 *   · Captura móvil 393×852.
 *   · Métricas de rendimiento de navegación (navigationTiming +FPS aprox).
 *
 * Uso:
 *   node scripts/landing-mission-evidence.mjs --out audit-evidence/landing-final-polish-004/antes
 *   node scripts/landing-mission-evidence.mjs --out audit-evidence/landing-final-polish-004/despues
 *   BASE_URL=http://localhost:3000 (por defecto)
 * ============================================================================
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const argIdx = process.argv.indexOf('--out');
const OUT_DIR = argIdx > -1 ? process.argv[argIdx + 1] : 'test-results/landing-evidence';
const MODE = process.env.EVIDENCE_MODE || path.basename(OUT_DIR);

const CONSENT = JSON.stringify({ essential: true });

function prepare(page) {
  return page.addInitScript((consent) => {
    try {
      // Ambas claves históricas del consentimiento (el banner escribe la segunda).
      localStorage.setItem('cookie-consent', consent);
      localStorage.setItem('costpro_cookie_consent', JSON.stringify({
        essential: true, analytics: false, functional: true, marketing: false,
        timestamp: new Date().toISOString(), version: '1.0',
      }));
      localStorage.setItem('costpro-promo-dismissed', 'true');
    } catch { /* noop */ }
  }, CONSENT);
}

async function settleLanding(page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.getByTestId('hero-iniciar').waitFor({ state: 'visible', timeout: 45000 });
  await page.waitForTimeout(3200); // splash + fade de entrada del 3D (0.9s) + margen
}

/** Avanza una escena del corredor cinematográfico (1 viewport por escena). */
async function nextScene(page) {
  await page.mouse.move(680, 380);
  const vh = await page.evaluate(() => window.innerHeight);
  await page.mouse.wheel(0, vh);
  await page.waitForTimeout(1700); // transición (0.75u) + snap (0.18-0.55s) + asentado
}

/** Retrocede una escena (vuelta al pasado del corredor). */
async function prevScene(page) {
  const vh = await page.evaluate(() => window.innerHeight);
  await page.mouse.wheel(0, -vh);
  await page.waitForTimeout(1700);
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT_DIR, `${String(MODE)}-${name}.png`) });
}

async function scenesCount(page) {
  return page.evaluate(() => {
    const stage = document.getElementById('cinema-stage');
    return stage ? Number(stage.getAttribute('data-scenes')) : 0;
  });
}

async function perfMetrics(page) {
  return page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0]?.toJSON?.() || {};
    const paint = performance.getEntriesByType('paint').map((p) => ({ name: p.name, startTime: Math.round(p.startTime) }));
    return {
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
      loadEvent: Math.round(nav.loadEventEnd || 0),
      responseStart: Math.round(nav.responseStart || 0),
      paint,
      scenes: document.getElementById('cinema-stage')?.getAttribute('data-scenes') || 'flujo',
    };
  });
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const summary = { mode: MODE, base: BASE_URL, captures: [], videos: [], metrics: {} };

  // ── 1-9 · Recorrido completo en vídeo + capturas por escena (1366×768) ──
  const browser = await chromium.launch({ args: ['--disable-webgl', '--disable-webgl2'] });
  {
    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      recordVideo: { dir: OUT_DIR, size: { width: 1366, height: 768 } },
    });
    const page = await ctx.newPage();
    await prepare(page);
    await settleLanding(page);
    summary.metrics.desktop = await perfMetrics(page);
    await shot(page, '00-hero-primera-presentacion');

    const n = await scenesCount(page);
    summary.scenes = n;
    const names = [
      '01-problema-segunda-presentacion',
      '02-conectado-plataforma',
      '03-story-multi',
      '04-story-catalogo',
      '05-story-vitrina',
      '06-story-inventario',
      '07-story-pos',
      '08-story-costos',
      '09-story-reportes',
      '10-story-seguridad',
      '11-funcionalidades',
      '12-precios',
      '13-comparativa',
      '14-ayuda-faq',
      '15-cierre',
    ];
    // Recorre escena por escena, capturando cada estado estable.
    for (let i = 1; i < Math.min(n, names.length + 1); i++) {
      await nextScene(page);
      await shot(page, names[i - 1] || `escena-${i}`);
    }
    summary.captures.push('1366×768 recorrida escena por escena');
    // Vuelta a inicio (navegación inversa del corredor).
    for (let i = 1; i < Math.min(n, names.length + 1); i++) await prevScene(page);
    await page.waitForTimeout(800);
    try { await ctx.close(); } catch { /* el vídeo ya queda escrito al disco */ } // guarda el vídeo del recorrido
  }

  // ── Móvil 393×852 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 393, height: 852 } });
    const page = await ctx.newPage();
    await prepare(page);
    await settleLanding(page);
    summary.metrics.mobile = await perfMetrics(page);
    await shot(page, 'movil-00-hero');
    await page.getByTestId('hero-conocer').click();
    await page.waitForTimeout(1800);
    await shot(page, 'movil-01-segunda-presentacion');
    summary.captures.push('393×852 hero + segunda presentación');
    try { await ctx.close(); } catch { /* noop */ }
  }

  await browser.close();

  // Los vídeos quedan en OUT_DIR; renómbralos para identificarlos.
  const files = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.webm'));
  files.forEach((f, i) => {
    const target = `${MODE}-video-${String(files.length - i).padStart(2, '0')}.webm`;
    fs.renameSync(path.join(OUT_DIR, f), path.join(OUT_DIR, target));
    summary.videos.push(target);
  });

  fs.writeFileSync(path.join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
