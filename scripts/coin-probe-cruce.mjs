#!/usr/bin/env node
// Sonda del cruce con GESTO CONTINUO (rueda): el snap de GSAP solo dispara
// tras el idle — con gesto real el scrub sigue al gesto. Muestrea
// (scrollY, opacidad del flash del puff cine) y captura fotogramas.
import { chromium } from 'playwright';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.addInitScript(() => { try { sessionStorage.setItem('adn-cine-splash-1', '1'); } catch {} });
await page.goto('http://localhost:3000', { waitUntil: 'domcontentloaded', timeout: 120000 });
await page.waitForSelector('.adn-splash', { state: 'attached', timeout: 20000 }).catch(() => {});
await page.waitForSelector('.adn-splash', { state: 'detached', timeout: 25000 }).catch(() => {});
await page.waitForTimeout(1000);

// Puff cine = el de position:fixed
const sample = () => page.evaluate(() => {
  const puffs = [...document.querySelectorAll('[data-testid="adn-puff"]')];
  const cine = puffs.find((p) => getComputedStyle(p).position === 'fixed');
  const flash = cine?.children[1];
  const coin = document.querySelector('[data-testid="adn-coin"] .h-full');
  return {
    y: +(window.scrollY / window.innerHeight).toFixed(3),
    flash: flash ? +getComputedStyle(flash).opacity.slice(0, 5) : null,
    coinScale: coin ? getComputedStyle(coin.parentElement.parentElement).transform.slice(0, 26) : null,
  };
});

// Gesto continuo: 24 pasos de rueda (~1200px/s) de 0.05vh a 0.75vh
const steps = 24;
const samples = [];
for (let i = 0; i < steps; i++) {
  await page.mouse.wheel(0, 30); // 30px por paso → ~720px total ≈ 0.8vh
  await page.waitForTimeout(50);
  if (i % 2 === 0) samples.push(await sample());
}
console.log(samples.map((s) => `y=${s.y} flash=${s.flash}`).join('\n'));

// Fotogramas de evidencia: repetir el gesto con capturas en el cruce
const shots = [
  { at: 0.30, name: 'cine-30' },
  { at: 0.38, name: 'cine-38' },
  { at: 0.46, name: 'cine-46' },
];
for (const s of shots) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);
  const target = await page.evaluate((f) => window.innerHeight * f, s.at);
  // gesto continuo hasta el objetivo
  let y = 0;
  while (y < target) {
    await page.mouse.wheel(0, 28);
    await page.waitForTimeout(28);
    y = await page.evaluate(() => window.scrollY);
  }
  await page.screenshot({ path: `/tmp/coin-${s.name}.png` });
  const st = await sample();
  console.log(`${s.name}: y=${st.y} flash=${st.flash}`);
}
await browser.close();
