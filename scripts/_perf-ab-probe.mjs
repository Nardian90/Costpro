/**
 * ADNEGOCIO-LANDING-CINEMATIC-POLISH-003 — probe de rendimiento A/B (FASE 8).
 * Mismo flujo que la visita real (splash → hero en reposo), sin screenshots
 * (la medición no debe competir con la captura). Uso:
 *   bun scripts/_perf-ab-probe.mjs <etiqueta> <salida.json>
 */
import { chromium } from '@playwright/test';
import { writeFileSync } from 'fs';

const LABEL = process.argv[2] || 'run';
const OUT = process.argv[3] || `/tmp/perf-${LABEL}.json`;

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

const CASES = [
  { name: '390', width: 390, height: 844, mobile: true },
  { name: '1440', width: 1440, height: 900, mobile: false },
];

const browser = await chromium.launch();
const out = { label: LABEL, cases: {}, ts: new Date().toISOString() };

for (const c of CASES) {
  const ctx = await browser.newContext({
    viewport: { width: c.width, height: c.height },
    deviceScaleFactor: 1,
    ...(c.mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  // 3 cargas: la 1ª compila en dev (no medible), se mide la 3ª estable.
  for (let i = 1; i <= 3; i++) {
    await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector('[data-testid="adn-splash"]', { timeout: 15000 }).catch(() => {});
    await page
      .waitForSelector('[data-testid="adn-splash"]', { state: 'detached', timeout: 15000 })
      .catch(() => {});
    await page.waitForTimeout(i < 3 ? 1500 : 2500);
    if (i === 3) {
      out.cases[c.name] = {
        splashConteo: await page.evaluate(perfProbe, 1500).catch(() => null),
        heroReposo: await page.evaluate(perfProbe, 2500).catch(() => null),
      };
    }
  }
  await ctx.close();
}
await browser.close();
writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(LABEL, JSON.stringify(out.cases));
