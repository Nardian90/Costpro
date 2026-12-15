/**
 * ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001 — capturas de evidencia.
 * Uso: bun scripts/landing-cinematic-shots.mjs <prefijo> [modo]
 *   modo "antes": captura el estado previo (etiqueta en nombre de archivo)
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const PREFIX = process.argv[2] || 'shot';
const OUT = '/home/z/my-project/Costpro/docs/audits/adnegocio-landing-cinematic-experience-001/evidencias';
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1024', width: 1024, height: 768 },
  { name: '768', width: 768, height: 1024 },
  { name: '390', width: 390, height: 844 },
  { name: '360', width: 360, height: 740 },
];

const browser = await chromium.launch();
for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  try {
    await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(6500); // splash + entrance
    await page.screenshot({ path: `${OUT}/${PREFIX}-${vp.name}-top.png` });
    // scroll medio
    await page.evaluate(() => window.scrollTo(0, window.innerHeight * 1.6));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/${PREFIX}-${vp.name}-mid.png` });
    // fondo (footer)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/${PREFIX}-${vp.name}-end.png` });
    console.log(`${PREFIX}-${vp.name}: ok`);
  } catch (e) {
    console.error(`${PREFIX}-${vp.name}: ERROR ${e.message.split('\n')[0]}`);
  }
  await ctx.close();
}
await browser.close();
console.log('LISTO —', OUT);
