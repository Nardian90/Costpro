#!/usr/bin/env node
/**
 * probe-heights.js — PERF-ADN-MOBILE-001 · diagnóstico de fases de altura
 * ============================================================================
 * Carga la apertura autenticada (sin throttle, solo para diagnóstico de
 * layout) y registra la EVOLUCIÓN de alturas del bloque dashboard del Inicio
 * (sección [data-testid="inicio-store-dashboard"]) y del contenedor del chat,
 * con marcas de tiempo — para calibrar el esqueleto PERF-1 contra las alturas
 * REALES de cada fase (placeholder de dynamic import → esqueleto → contenido).
 *
 * Uso: node scripts/perf/probe-heights.js --state /tmp/adn-perf-state.json
 */
'use strict';
const { chromium } = require('playwright');

async function main() {
  const state = process.argv.includes('--state')
    ? process.argv[process.argv.indexOf('--state') + 1]
    : '/tmp/adn-perf-state.json';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 800 },
    isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    storageState: state,
  });
  const page = await ctx.newPage();
  await page.goto('http://localhost:3000', { waitUntil: 'load', timeout: 60000 });

  const heights = await page.evaluate(() => new Promise((resolve) => {
    const log = [];
    let last = -1;
    const t0 = performance.now();
    const sample = () => {
      const section = document.querySelector('[data-testid="inicio-store-dashboard"]');
      const chatHost = document.querySelector('.max-w-4xl');
      const entry = {
        at: Math.round(performance.now() - t0),
        sectionH: section ? Math.round(section.getBoundingClientRect().height) : null,
        chatH: chatHost ? Math.round(chatHost.getBoundingClientRect().height) : null,
        docH: Math.round(document.documentElement.scrollHeight),
      };
      const key = `${entry.sectionH}|${entry.chatH}`;
      if (key !== last) { log.push(entry); last = key; }
      if (performance.now() - t0 < 15000) setTimeout(sample, 120);
      else resolve(log);
    };
    sample();
  }));

  console.log('t(ms) | section(dashboard) | chat | doc');
  for (const h of heights) console.log(`${String(h.at).padStart(6)} | ${String(h.sectionH).padStart(8)} | ${String(h.chatH).padStart(4)} | ${h.docH}`);
  await browser.close();
}
main().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
