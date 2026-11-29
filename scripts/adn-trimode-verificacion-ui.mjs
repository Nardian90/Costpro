/**
 * ADN-3D-TRIMODE-001 — Verificación UI real (solo lectura) de los TRES modos.
 *
 *   §1 DASHBOARD   — límites estrictos de altura del núcleo ADN: top == fila
 *                    Transacciones·Ticket·Unidades; bottom == borde inferior
 *                    de «Dólar informal · USD». Sin solapes ni scroll extra.
 *   §2 LANDING     — tras el loading, presentación de marca + COMENZAR:
 *                    autenticado → dashboard; no autenticado → landing con
 *                    modal de acceso (?login=1, mecanismo existente).
 *   §3 SCREENSAVER — activación manual (icono) y automática (override
 *                    sessionStorage); Escape sale y el estado del dashboard
 *                    (vista + scroll) queda intacto; sesión intacta.
 *
 * Uso: node scripts/adn-trimode-verificacion-ui.mjs
 * Evidencia → /home/z/my-project/download/adn-trimode-evidencia/
 */

import { chromium } from 'playwright';
import fs from 'fs';

const BASE = 'http://localhost:3000';
const EMAIL = 'admin@costpro.com';
const PASSWORD = process.env.COSTPRO_E2E_PASSWORD || 'Costpro-Mision14-15Oct-2026!';
const OUT = '/home/z/my-project/download/adn-trimode-evidencia';
// Ejecución por secciones (el sandbox mata procesos de fondo entre llamadas →
// cada llamada arranca su servidor y corre UNA sección): SECTION=dashboard|screensaver|landing|movil
const SECTION = process.env.SECTION || 'todo';
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const check = (id, desc, ok, detail = '') => {
  results.push({ id, desc, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'} · ${id} — ${desc}${detail ? ` (${detail})` : ''}`);
};

const browser = await chromium.launch();

async function newPage(opts, initScript) {
  const page = await browser.newPage({ ...opts });
  page._consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') page._consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => page._consoleErrors.push('PAGEERROR: ' + err.message));
  if (initScript) await page.addInitScript(initScript);
  return page;
}

async function dismissCookies(page) {
  const cookieBtn = page.getByRole('button', { name: /Aceptar todas/i }).first();
  try {
    await cookieBtn.waitFor({ state: 'visible', timeout: 8000 });
    await cookieBtn.click();
    await page.waitForTimeout(300);
  } catch {}
}

/** Login por el modal existente (¿login=1) — el único flujo del producto. */
async function login(page) {
  await page.goto(`${BASE}/?login=1`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await dismissCookies(page);
  await page.locator('[role="dialog"] input[type="email"]').first().fill(EMAIL);
  await page.locator('[role="dialog"] input[type="password"]').first().fill(PASSWORD);
  await page.locator('[role="dialog"] button[type="submit"]').first().click();
  await page.waitForTimeout(2500);
}

async function goToDashboard(page) {
  await page.goto(`${BASE}/?view=dashboard`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  // ADN-3D-TRIMODE-001: tras el loading aparece el intro de marca — COMENZAR
  // conduce al dashboard (autenticado). Sin intro (?login=1), entra directo.
  const startBtn = page.locator('[data-testid="adn-core-start"]');
  try {
    await startBtn.waitFor({ state: 'visible', timeout: 20000 });
    await startBtn.click();
  } catch {}
  await page.waitForSelector('[data-perf-marker="dashboard-ready"]', { timeout: 90000 }).catch(() => {});
  await page.waitForSelector('[data-testid="adn-core-identity"]', { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(1200); // canvas + primer frame
}

const rect = (el) => ({
  top: Math.round(el.getBoundingClientRect().top + window.scrollY),
  bottom: Math.round(el.getBoundingClientRect().bottom + window.scrollY),
  left: Math.round(el.getBoundingClientRect().left + window.scrollX),
  right: Math.round(el.getBoundingClientRect().right + window.scrollX),
  width: Math.round(el.getBoundingClientRect().width),
  height: Math.round(el.getBoundingClientRect().height),
});

async function canvasAnimating(page, scopeSel) {
  // WebGL sin preserveDrawingBuffer: toDataURL devuelve siempre el mismo
  // buffer vacío → la comprobación honesta es por fotogramas del ELEMENTO
  // (método certificado del script ADN-DASHBOARD-INTEGRATION-001).
  // `scopeSel`: con el protector activo hay DOS núcleos en el DOM (el del
  // dashboard, debajo, y el del overlay) — el screenshot del equivocado haría
  // scrollIntoView del dashboard y contaminaría el estado medido.
  try {
    const el = page
      .locator(scopeSel ? `${scopeSel} [data-testid="adn-core-identity"]` : '[data-testid="adn-core-identity"]')
      .first();
    await el.waitFor({ state: 'visible', timeout: 10000 });
    const containerSel = scopeSel ? `${scopeSel} [data-testid="adn-core-identity"]` : '[data-testid="adn-core-identity"]';
    const hayCanvas = await page
      .waitForSelector(`${containerSel} canvas`, { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    if (!hayCanvas) return { ok: false, detail: 'sin canvas' };
    const f1 = await el.screenshot();
    await page.waitForTimeout(700);
    const f2 = await el.screenshot();
    return { ok: !f1.equals(f2), detail: `bytes=${f1.length}/${f2.length}` };
  } catch (e) {
    return { ok: false, detail: e.message.slice(0, 80) };
  }
}

/* ════════════════ §1 DASHBOARD — límites estrictos de altura ════════════════ */
if (SECTION === 'todo' || SECTION === 'dashboard') {
console.log('\n── §1 MODO DASHBOARD ──');
for (const vp of [
  { name: 'escritorio-1440', width: 1440, height: 900 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'movil-390', width: 390, height: 844 },
]) {
  const page = await newPage({ viewport: { width: vp.width, height: vp.height } });
  try {
    await login(page);
    await goToDashboard(page);
    await dismissCookies(page);

    const geo = await page.evaluate(() => {
      const q = (sel) => document.querySelector(sel);
      const nucleo = q('[data-testid="adn-core-media-slot"]') || q('[data-testid="adn-core-identity"]');
      const kpiRow = q('[data-testid="kpi-secondary-row"]');
      const dolar = q('[data-testid="fx-card"], [data-testid="fx-card-loading"], [data-testid="fx-card-error"]');
      if (!nucleo || !kpiRow || !dolar) return { found: false, nucleo: !!nucleo, kpiRow: !!kpiRow, dolar: !!dolar };
      const r = (el) => {
        const b = el.getBoundingClientRect();
        return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, width: b.width, height: b.height };
      };
      return {
        found: true,
        lg: window.innerWidth >= 1024,
        nucleo: r(nucleo),
        kpiRow: r(kpiRow),
        dolar: r(dolar),
        docScrollW: document.scrollingElement.scrollWidth,
        innerW: window.innerWidth,
      };
    });

    check(`dash-${vp.name}-presente`, 'núcleo ADN + fila KPI + tarjeta dólar presentes', geo.found);

    if (geo.found && geo.lg) {
      const topDiff = Math.abs(geo.nucleo.top - geo.kpiRow.top);
      const botDiff = Math.abs(geo.nucleo.bottom - geo.dolar.bottom);
      check(
        `dash-${vp.name}-top-fila-kpi`,
        'borde superior del núcleo == inicio de la fila Transacciones·Ticket·Unidades (≤3px)',
        topDiff <= 3,
        `diff ${topDiff.toFixed(1)}px`
      );
      check(
        `dash-${vp.name}-bottom-dolar`,
        'borde inferior del núcleo == límite inferior de Dólar informal · USD (≤3px)',
        botDiff <= 3,
        `diff ${botDiff.toFixed(1)}px`
      );
      const noOverlap =
        geo.nucleo.left >= Math.min(geo.kpiRow.right, geo.dolar.right) - 1 ||
        geo.nucleo.top >= geo.kpiRow.top - 1;
      check(`dash-${vp.name}-sin-solape`, 'sin superposición con indicadores/tarjeta cambiaria', noOverlap);
    }

    if (geo.found && !geo.lg) {
      check(
        `dash-${vp.name}-apilado-sin-desborde`,
        'móvil/tablet: composición apilada, tarjetas íntegras, núcleo presente',
        geo.nucleo.height > 100 && geo.kpiRow.height > 40
      );
    }

    check(
      `dash-${vp.name}-sin-scroll-h`,
      'sin scroll horizontal',
      geo.docScrollW <= geo.innerW + 1,
      `scrollW ${geo.docScrollW} vs ${geo.innerW}`
    );

    const anim = await canvasAnimating(page);
    check(`dash-${vp.name}-canvas-vivo`, 'canvas WebGL presente y animando', anim.ok, anim.detail);

    const cards = await page.evaluate(() => {
      const ids = ['kpi-sales-card', 'kpi-ops', 'kpi-avg-ticket', 'kpi-units'];
      return ids.map((id) => ({ id, ok: Boolean(document.querySelector(`[data-testid="${id}"]`)) }));
    });
    check(
      `dash-${vp.name}-tarjetas-intactas`,
      'tarjetas financieras intactas (ventas/transacciones/ticket/unidades)',
      cards.every((c) => c.ok),
      cards.map((c) => `${c.id}:${c.ok}`).join(' ')
    );

    await page.screenshot({ path: `${OUT}/dash-${vp.name}.png`, fullPage: false });
    const consoleOk = page._consoleErrors.length === 0;
    check(`dash-${vp.name}-consola`, 'cero errores de consola', consoleOk, page._consoleErrors.slice(0, 2).join(' | '));
  } catch (e) {
    check(`dash-${vp.name}-excepcion`, 'flujo sin excepciones', false, e.message.slice(0, 160));
  }
  await page.close();
}
}

/* ════════════════ §3 SCREENSAVER (manual + automática + salida) ════════════════ */
if (SECTION === 'todo' || SECTION === 'screensaver') {
console.log('\n── §3 MODO SCREENSAVER ──');
{
  const page = await newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await login(page);
    await goToDashboard(page);
    await dismissCookies(page);

    const readScroll = () =>
      page.evaluate(() => {
        // El Inicio scrollea DENTRO de su vista (overflow-y-auto propio);
        // sumamos todos los candidatos + el documento.
        const sels = ['.terminal-content', '[data-testid="ai-command-center"]'];
        let total = window.scrollY;
        for (const sel of sels) {
          const el = document.querySelector(sel);
          if (el) total += el.scrollTop;
        }
        return total;
      });

    // ── A) Preservación de estado con la activación AUTOMÁTICA (la ruta real
    //    de la misión): override de QA 15 s (deja preparar el scroll con
    //    margen) en la MISMA pestaña → scroll con wheel hasta estabilizar →
    //    SIN tocar nada → el protector llega solo → Escape → scroll EXACTO y
    //    sesión intactos. (Sin clics de icono aquí: Playwright auto-scrollaría
    //    al clicar y contaminaría la medición.)
    await page.evaluate(() => {
      try { sessionStorage.setItem('adn-screensaver-ms', '15000'); } catch {}
    });
    await goToDashboard(page);
    await page.waitForSelector('[data-testid="kpi-sales-card"]', { timeout: 60000 }).catch(() => {});
    await page.mouse.move(720, 450);
    await page.mouse.wheel(0, 600);
    // El wheel en headless puede procesarse con retraso — se espera a que el
    // scroll real aparezca (determinista, sin carreras).
    await page.waitForFunction(
      () => {
        const sels = ['.terminal-content', '[data-testid="ai-command-center"]'];
        let total = window.scrollY;
        for (const sel of sels) {
          const el = document.querySelector(sel);
          if (el) total += el.scrollTop;
        }
        return total >= 100;
      },
      { timeout: 8000 }
    ).catch(() => {});
    const preScroll = await readScroll();
    check('saver-scroll-preparado', 'scroll de prueba establecido (>0)', preScroll > 0, `scroll=${preScroll}`);

    await page.waitForSelector('[data-testid="screensaver-overlay"]', { timeout: 30000 });
    await page.waitForSelector('[data-testid="adn-core-identity"]', { timeout: 30000 });
    await page.waitForTimeout(1200);
    check('saver-auto-inactividad', 'activación automática por inactividad (umbral override 15s)', true);
    await page.screenshot({ path: `${OUT}/saver-auto-1440.png` });

    const saverAnim = await canvasAnimating(page, '[data-testid="screensaver-overlay"]');
    check('saver-canvas-vivo', 'protector: canvas 3D animando a pantalla completa', saverAnim.ok, saverAnim.detail);

    const saverHint = await page.locator('[data-testid="adn-core-exit-hint"]').count();
    check('saver-pista-salida', 'pista de salida visible (Escape / interacción)', saverHint === 1);

    // Salida por Escape → mismo lugar, sin recargar ni perder sesión.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    const overlayGone = (await page.locator('[data-testid="screensaver-overlay"]').count()) === 0;
    const postScroll = await readScroll();
    const stillAuthed = await page.evaluate(() => Boolean(localStorage.getItem('costpro-auth-store') || Object.keys(localStorage).some((k) => k.includes('auth-token'))));
    check('saver-escape-cierra', 'Escape cierra el protector', overlayGone);
    check('saver-estado-intacto', 'scroll del dashboard preservado tras salir', Math.abs(preScroll - postScroll) <= 2, `pre ${preScroll} vs post ${postScroll}`);
    check('saver-sesion-intacta', 'sesión de autenticación intacta (no es logout)', stillAuthed);
    await page.screenshot({ path: `${OUT}/saver-despues-escape-1440.png` });

    // ── B) Activación MANUAL con el icono del encabezado (misión §4).
    await page.locator('[data-testid="screensaver-activate"]').click();
    await page.waitForSelector('[data-testid="screensaver-overlay"]', { timeout: 15000 });
    await page.waitForTimeout(1000);
    check('saver-manual-icono', 'icono del encabezado activa el protector (overlay + núcleo)', true);
    await page.screenshot({ path: `${OUT}/saver-manual-1440.png` });
    // Salida por interacción explícita (clic).
    await page.mouse.click(720, 450);
    await page.waitForTimeout(600);
    check('saver-clic-sale', 'interacción explícita (clic) sale del protector', (await page.locator('[data-testid="screensaver-overlay"]').count()) === 0);
    await page.evaluate(() => { try { sessionStorage.removeItem('adn-screensaver-ms'); } catch {} });
  } catch (e) {
    check('saver-excepcion', 'flujo screensaver sin excepciones', false, e.message.slice(0, 160));
  }
  await page.close();
}
}

/* ════════════════ §2 LANDING — presentación de marca + COMENZAR ════════════════ */
if (SECTION === 'todo' || SECTION === 'landing') {
console.log('\n── §2 MODO LANDING ──');
{
  // (a) NO autenticado → COMENZAR conduce al flujo de acceso (modal login).
  const anon = await newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await anon.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await anon.waitForSelector('[data-testid="adn-brand-intro"]', { timeout: 60000 });
    await anon.waitForSelector('[data-testid="adn-core-identity"]', { timeout: 60000 });
    await anon.waitForTimeout(2200); // entrada cinematográfica + primer frame
    check('landing-intro-tras-loading', 'tras el loading aparece la presentación de marca (intro)', true);
    const introAnim = await canvasAnimating(anon);
    check('landing-canvas-vivo', 'intro: canvas 3D animando a pantalla completa', introAnim.ok, introAnim.detail);
    await anon.screenshot({ path: `${OUT}/landing-intro-1440.png` });

    await anon.locator('[data-testid="adn-core-start"]').click();
    await anon.waitForTimeout(1200);
    const loginModal = await anon.locator('[role="dialog"] input[type="email"]').count();
    check('landing-comenzar-anon', 'COMENZAR sin sesión → flujo de acceso (modal de login abierto)', loginModal >= 1);
    await anon.screenshot({ path: `${OUT}/landing-comenzar-anon-1440.png` });
  } catch (e) {
    check('landing-anon-excepcion', 'flujo landing anónimo sin excepciones', false, e.message.slice(0, 160));
  }
  await anon.close();

  // (b) AUTENTICADO → COMENZAR conduce al dashboard.
  const auth = await newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await login(auth);
    // Recarga limpia SIN ?login=1 para ver el intro con sesión activa.
    await auth.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await dismissCookies(auth);
    await auth.waitForSelector('[data-testid="adn-brand-intro"]', { timeout: 60000 });
    await auth.waitForSelector('[data-testid="adn-core-start"]', { timeout: 30000 });
    await auth.waitForTimeout(1500);
    await auth.screenshot({ path: `${OUT}/landing-intro-autenticado-1440.png` });
    await auth.locator('[data-testid="adn-core-start"]').click();
    await auth.waitForSelector('[data-perf-marker="dashboard-ready"]', { timeout: 90000 });
    check('landing-comenzar-auth', 'COMENZAR con sesión → dashboard (sin login, sin recarga de auth)', true);
    await auth.waitForTimeout(1000);
    await auth.screenshot({ path: `${OUT}/landing-comenzar-auth-dashboard.png` });
  } catch (e) {
    check('landing-auth-excepcion', 'flujo landing autenticado sin excepciones', false, e.message.slice(0, 160));
  }
  await auth.close();
}
}

/* ════════════════ MÓVIL — intro y protector responsive ════════════════ */
if (SECTION === 'todo' || SECTION === 'landing' || SECTION === 'movil') {
console.log('\n── §6 MÓVIL (390×844) ──');
{
  const m = await newPage({ viewport: { width: 390, height: 844 } });
  try {
    await m.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await m.waitForSelector('[data-testid="adn-brand-intro"]', { timeout: 60000 });
    await m.waitForTimeout(2000);
    const fits = await m.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);
    check('landing-movil-sin-scroll-h', 'intro móvil sin scroll horizontal', fits);
    await m.screenshot({ path: `${OUT}/landing-intro-movil-390.png` });
    await m.locator('[data-testid="adn-core-start"]').click();
    await m.waitForTimeout(1200);
    const loginModal = await m.locator('[role="dialog"] input[type="email"]').count();
    check('landing-movil-comenzar', 'COMENZAR en móvil → flujo de acceso', loginModal >= 1);
  } catch (e) {
    check('landing-movil-excepcion', 'flujo móvil sin excepciones', false, e.message.slice(0, 160));
  }
  await m.close();
}
}

await browser.close();

const passed = results.filter((r) => r.ok).length;
const summary = { fecha: new Date().toISOString(), mision: 'ADN-3D-TRIMODE-001', total: results.length, pass: passed, fail: results.length - passed, resultados: results };
fs.writeFileSync(`${OUT}/resultados.json`, JSON.stringify(summary, null, 2));
console.log(`\n${passed}/${results.length} checks PASS — evidencia en ${OUT}`);
process.exit(passed === results.length ? 0 : 1);
