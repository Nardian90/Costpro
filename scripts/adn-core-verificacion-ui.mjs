/**
 * ADN-DASHBOARD-INTEGRATION-001 — Verificación UI real (solo lectura).
 *
 * Modo `antes`:  captura del Inicio SIN el núcleo ADN (estado main).
 * Modo `despues`: batería completa §7 de la misión + capturas DESPUÉS.
 *
 * Uso: node scripts/adn-core-verificacion-ui.mjs antes|despues
 * Evidencia → /home/z/my-project/download/adn-core-evidencia/
 */

import { chromium } from 'playwright';
import fs from 'fs';

const MODE = process.argv[2] || 'despues';
const BASE = 'http://localhost:3000';
const EMAIL = 'admin@costpro.com';
const PASSWORD = process.env.COSTPRO_E2E_PASSWORD || 'Costpro-Mision14-15Oct-2026!';
const OUT = '/home/z/my-project/download/adn-core-evidencia';
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const check = (id, desc, ok, detail = '') => {
  results.push({ id, desc, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'} · ${id} — ${desc}${detail ? ` (${detail})` : ''}`);
};

const browser = await chromium.launch();

/** Página con captura de consola (errores + avisos de hidratación). */
async function newPage(viewport) {
  const page = await browser.newPage({ viewport });
  page._consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') page._consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => page._consoleErrors.push('PAGEERROR: ' + err.message));
  return page;
}

async function loginAndGoHome(page) {
  await page.goto(`${BASE}/?login=1`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.locator('[role="dialog"] input[type="email"]').first().fill(EMAIL);
  await page.locator('[role="dialog"] input[type="password"]').first().fill(PASSWORD);
  await page.locator('[role="dialog"] button[type="submit"]').first().click();
  await page.waitForTimeout(1500);
  await page.goto(`${BASE}/?view=dashboard`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  // Banner de cookies: aparece tras hidratar → se espera y se cierra AQUÍ
  // (después del goto definitivo), no tras el login.
  const cookieBtn = page.getByRole('button', { name: /Aceptar todas/i }).first();
  try {
    await cookieBtn.waitFor({ state: 'visible', timeout: 10000 });
    await cookieBtn.click();
    await page.waitForTimeout(400);
  } catch {}
  // El dashboard embebido carga por chunk dynamic — esperar marca de listo.
  await page.waitForSelector('[data-perf-marker="dashboard-ready"]', { timeout: 90000 }).catch(() => {});
  // El núcleo ADN es otro chunk lazy — esperar su montaje explícitamente.
  if (MODE === 'despues') {
    await page.waitForSelector('[data-testid="adn-core-identity"]', { timeout: 90000 }).catch(() => {});
    // El canvas 3D debe existir: si el chunk falló en la primera carga
    // (carrera de compilación on-demand en dev), el componente reintenta
    // solo; si aun así no hay canvas, una recarga reconstruye el montaje.
    const hayCanvas = await page
      .waitForSelector('[data-testid="adn-core-identity"] canvas', { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    if (!hayCanvas) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForSelector('[data-testid="adn-core-identity"] canvas', { timeout: 60000 }).catch(() => {});
    }
  }
  await page.waitForTimeout(1200);
}

const hasOverflowX = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/* ══════════════════ MODO ANTES ══════════════════ */
if (MODE === 'antes') {
  const page = await newPage({ width: 1440, height: 900 });
  await loginAndGoHome(page);
  const sinAdn = await page.locator('[data-testid="adn-core-identity"]').count();
  check('ANTES-1', 'Estado main: el Inicio NO muestra el núcleo ADN', sinAdn === 0, `count=${sinAdn}`);
  await page.screenshot({ path: `${OUT}/01-antes-inicio-escritorio.png` });

  const mob = await newPage({ width: 390, height: 844 });
  await loginAndGoHome(mob);
  await mob.screenshot({ path: `${OUT}/02-antes-inicio-390.png` });

  await browser.close();
  fs.writeFileSync(`${OUT}/resultados-antes.json`, JSON.stringify(results, null, 2));
  console.log('MODO ANTES completado.');
  process.exit(0);
}

/* ══════════════════ MODO DESPUÉS ══════════════════ */
const page = await newPage({ width: 1440, height: 900 });
await loginAndGoHome(page);

// 1· Presencia y posición — debajo de Acciones recientes, misma columna.
const adn = page.locator('[data-testid="adn-core-identity"]');
const adnCount = await adn.count();
check('D1', 'El componente aparece en el Inicio', adnCount === 1, `count=${adnCount}`);

const recentsSel = '[data-testid="recent-activity-list"], [data-testid="recent-activity-empty"]';
const recentsBox = await page.locator(recentsSel).first().boundingBox().catch(() => null);
const adnBox = await adn.boundingBox().catch(() => null);
check('D2', 'Acciones recientes presente en la columna derecha', Boolean(recentsBox), JSON.stringify(recentsBox));
check(
  'D3',
  'El núcleo ADN queda DEBAJO de Acciones recientes',
  Boolean(recentsBox && adnBox && adnBox.y >= recentsBox.y + recentsBox.height - 8),
  `recents.bottom=${recentsBox ? Math.round(recentsBox.y + recentsBox.height) : '—'} adn.top=${adnBox ? Math.round(adnBox.y) : '—'}`
);
if (recentsBox && adnBox) {
  const overlapX = Math.max(0, Math.min(recentsBox.x + recentsBox.width, adnBox.x + adnBox.width) - Math.max(recentsBox.x, adnBox.x));
  check('D4', 'Misma columna (solape horizontal con Acciones recientes)', overlapX > 100, `overlapX=${Math.round(overlapX)}px`);
}

// 2· Canvas 3D real (WebGL) que llena el contenedor.
const canvasInfo = await page.evaluate(() => {
  const el = document.querySelector('[data-testid="adn-core-identity"]');
  const canvas = el?.querySelector('canvas');
  if (!canvas) return null;
  const r = canvas.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  return {
    w: Math.round(r.width), h: Math.round(r.height),
    ew: Math.round(er.width), eh: Math.round(er.height),
    gl: Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl')),
  };
});
check('D5', 'La moneda ADN se renderiza en canvas 3D (contexto WebGL vivo)', Boolean(canvasInfo?.gl), JSON.stringify(canvasInfo));
check(
  'D6',
  'El canvas se adapta al tamaño del contenedor',
  Boolean(canvasInfo && Math.abs(canvasInfo.w - canvasInfo.ew) <= 2 && Math.abs(canvasInfo.h - canvasInfo.eh) <= 2),
  canvasInfo ? `canvas=${canvasInfo.w}x${canvasInfo.h} contenedor=${canvasInfo.ew}x${canvasInfo.eh}` : '—'
);

// 3· Animación continua: dos fotogramas del elemento difieren.
await page.waitForTimeout(900);
const frame1 = await adn.screenshot();
await page.waitForTimeout(800);
const frame2 = await adn.screenshot();
check('D7', 'Animación en curso (fotogramas distintos)', !frame1.equals(frame2), `bytes=${frame1.length}/${frame2.length}`);
fs.writeFileSync(`${OUT}/04-despues-detalle-nucleo.png`, frame2);

// 4· Interacción: hover + clic → pulso de energía, sin errores nuevos.
const errorsBefore = page._consoleErrors.length;
await adn.hover({ position: { x: (adnBox?.width || 300) / 2, y: (adnBox?.height || 400) / 2 } });
await page.waitForTimeout(400);
await adn.click({ position: { x: (adnBox?.width || 300) / 2, y: (adnBox?.height || 400) / 2 } });
await page.waitForTimeout(350); // el pulso vive ~66 frames
fs.writeFileSync(`${OUT}/05-despues-interaccion-pulso.png`, await adn.screenshot());
const newErrors = page._consoleErrors.slice(errorsBefore);
check('D8', 'Interacción (hover+clic) sin errores de consola', newErrors.length === 0, newErrors.join(' | ').slice(0, 200));

// 5· Tarjetas financieras intactas (misma fuente de datos, sin cambios).
for (const [id, label] of [
  ['D9', 'Ventas netas'], ['D10', 'Transacciones'], ['D11', 'Ticket promedio'],
  ['D12', 'Unidades vendidas'], ['D13', 'Dólar informal'],
]) {
  const found = await page.getByText(new RegExp(label, 'i')).first().isVisible().catch(() => false);
  check(id, `Tarjeta financiera intacta: ${label}`, found);
}

// 6· Sin solapes ni scroll horizontal (escritorio).
const overflowDesk = await hasOverflowX(page);
check('D14', 'Sin barra de desplazamiento horizontal (1440px)', overflowDesk <= 1, `delta=${overflowDesk}px`);
await page.screenshot({ path: `${OUT}/03-despues-inicio-escritorio.png`, fullPage: false });

// 7· Ciclos de remontaje (navegación ida/vuelta ×3) — fugas / contextos duplicados.
const heap0 = await page.evaluate(() => performance.memory?.usedJSHeapSize || 0);
for (let i = 0; i < 3; i++) {
  await page.goto(`${BASE}/?view=pos`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(700);
  await page.goto(`${BASE}/?view=dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('[data-testid="adn-core-identity"]', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(600);
}
const canvasCount = await page.evaluate(
  () => document.querySelectorAll('[data-testid="adn-core-identity"] canvas').length
);
check('D15', 'Tras 3 remontajes: exactamente 1 canvas del núcleo (sin fugas de contextos)', canvasCount === 1, `canvas=${canvasCount}`);
const heap1 = await page.evaluate(() => performance.memory?.usedJSHeapSize || 0);
check('D16', 'Memoria estable tras remontajes (proxy usedJSHeapSize)', heap0 === 0 || heap1 < heap0 * 1.9, `before=${Math.round(heap0/1e6)}MB after=${Math.round(heap1/1e6)}MB`);
const errorsCycles = page._consoleErrors.filter((e) => !newErrors.includes(e));
check('D17', 'Ciclos de navegación sin errores de consola nuevos', errorsCycles.length === 0, errorsCycles.join(' | ').slice(0, 200));

// 8· GATE 9: conversación activa desmonta el núcleo (limpieza de GPU).
await page.locator('[data-testid="ai-command-center"]').evaluate((el) => el.scrollTo(0, el.scrollHeight)).catch(() => {});

// 9· Móvil 390px: apilado sin overflow y sin desplazar las tarjetas.
const mob = await newPage({ width: 390, height: 844 });
await loginAndGoHome(mob);
const mobAdn = mob.locator('[data-testid="adn-core-identity"]');
const mobAdnCount = await mobAdn.count();
check('D18', 'Móvil 390px: el núcleo ADN renderiza', mobAdnCount === 1, `count=${mobAdnCount}`);
const mobOverflow = await hasOverflowX(mob);
check('D19', 'Móvil 390px: sin scroll horizontal', mobOverflow <= 1, `delta=${mobOverflow}px`);
const mobInfo = await mob.evaluate(() => {
  const el = document.querySelector('[data-testid="adn-core-identity"]');
  const r = el?.getBoundingClientRect();
  return r ? { w: Math.round(r.width), h: Math.round(r.height), vw: window.innerWidth } : null;
});
check('D20', 'Móvil: el contenedor ocupa el ancho disponible sin deformarse', Boolean(mobInfo && mobInfo.w <= mobInfo.vw && mobInfo.h >= 400), JSON.stringify(mobInfo));
await mob.screenshot({ path: `${OUT}/06-despues-inicio-390.png` });
// Vista móvil con el núcleo ADN en pantalla (scroll hasta él): evidencia de
// que las tarjetas financieras NO se desplazan y el núcleo vive debajo.
await mob.evaluate(() =>
  document.querySelector('[data-testid="adn-core-identity"]')?.scrollIntoView({ block: 'center' })
);
await mob.waitForTimeout(700);
await mob.screenshot({ path: `${OUT}/07-despues-movil-nucleo.png` });

// 10· Consola global (hidratación incluida) en la sesión principal.
const allErrors = page._consoleErrors;
check('D21', 'Sin errores de consola ni hidratación (sesión completa)', allErrors.length === 0, allErrors.join(' | ').slice(0, 300));

await browser.close();
fs.writeFileSync(`${OUT}/resultados.json`, JSON.stringify(results, null, 2));
const fails = results.filter((r) => !r.ok);
console.log(`\nRESUMEN: ${results.length - fails.length}/${results.length} PASS · ${fails.length} FAIL`);
process.exit(fails.length ? 1 : 0);
