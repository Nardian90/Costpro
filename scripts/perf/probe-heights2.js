#!/usr/bin/env node
/**
 * probe-heights2.js — PERF-ADN-MOBILE-001 · alturas finas por sección
 * ============================================================================
 * Extiende probe-heights.js: mide la evolución de la sección dashboard Y, al
 * final (contenido cargado), las alturas de CADA bloque interno (PageHeader,
 * indicadores, aside, ranking, resumen de actividad) + las del estado
 * esqueleto cuando ocurre. Base del calibrado del DashboardLoadingSkeleton.
 *
 * Uso: node scripts/perf/probe-heights2.js --state /tmp/adn-perf-state.json [--desktop]
 */
'use strict';
const { chromium } = require('playwright');

async function main() {
  const args = process.argv;
  const state = args.includes('--state') ? args[args.indexOf('--state') + 1] : '/tmp/adn-perf-state.json';
  const desktop = args.includes('--desktop');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: desktop ? { width: 1280, height: 800 } : { width: 360, height: 800 },
    isMobile: !desktop, hasTouch: !desktop, deviceScaleFactor: 2,
    storageState: state,
  });
  const page = await ctx.newPage();
  await page.goto('http://localhost:3000', { waitUntil: 'load', timeout: 60000 });

  const out = await page.evaluate(() => new Promise((resolve) => {
    const t0 = performance.now();
    const phases = [];
    let last = -1;
    const SEL = {
      section: '[data-testid="inicio-store-dashboard"]',
      indicators: 'section[aria-label="Resumen de indicadores operativos"]',
      aside: 'section[aria-label="Acciones recientes y mercado cambiario"]',
    };
    const measure = () => ({
      at: Math.round(performance.now() - t0),
      section: document.querySelector(SEL.section)?.getBoundingClientRect().height || null,
      indicators: document.querySelector(SEL.indicators)?.getBoundingClientRect().height || null,
      aside: document.querySelector(SEL.aside)?.getBoundingClientRect().height || null,
      ranking: document.querySelector('[data-testid="commercial-ranking-loading"]')?.getBoundingClientRect().height
        || document.querySelector('[data-testid="ranking-empty"]')?.closest('section')?.getBoundingClientRect().height || null,
      ready: !!document.querySelector('[data-perf-marker="dashboard-ready"]'),
    });
    const sample = () => {
      const m = measure();
      const key = `${m.section}|${m.indicators}|${m.aside}|${m.ranking}|${m.ready}`;
      if (key !== last) { phases.push(m); last = key; }
      if (performance.now() - t0 < 14000) setTimeout(sample, 120);
      else resolve({ phases, final: measure() });
    };
    sample();
  }));

  console.log(`perfil=${desktop ? 'desktop 1280' : 'mobile 360'} (px)`);
  console.log('t(ms) | section | indic | aside | ranking | ready');
  for (const p of out.phases) {
    console.log(`${String(p.at).padStart(6)} | ${String(Math.round(p.section)).padStart(6)} | ${String(Math.round(p.indicators)).padStart(5)} | ${String(Math.round(p.aside)).padStart(5)} | ${String(Math.round(p.ranking)).padStart(6)} | ${p.ready}`);
  }
  await browser.close();
}
main().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
