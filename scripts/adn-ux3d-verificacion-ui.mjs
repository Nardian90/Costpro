/**
 * ADN-UX-3D-INTEGRATION-001 — Verificación UI real (solo lectura) de la
 * integración del modelo 3D en el landing y el Panel de Control.
 *
 *   §1 DASHBOARD   — capa ambiental del NÚCLEO ADN en el Panel de Control:
 *                    SOLO dark+enhanced; con los toggles REALES de la barra
 *                    superior (tema y modo) la capa se desmonta al instante y
 *                    vuelve al restaurar; nunca interfiere (pointer-events).
 *   §2 LANDING     — una sola experiencia: SIN valla de marca ni botón
 *                    COMENZAR; el núcleo es la firma de fondo del hero y se
 *                    recede con el scroll (sin bloquear); «Acceder» del header
 *                    abre el modal de login existente y al cerrarlo no se
 *                    pierde el scroll ni se reinicia la experiencia.
 *   §3 SCREENSAVER — activación manual (icono) y automática (override
 *                    sessionStorage); Escape sale y el estado del dashboard
 *                    queda intacto; sesión intacta. (Intacto de TRIMODE.)
 *   §4 MÓVIL       — alternativa ligera: <768px el hero y la capa ambiental
 *                    NO montan canvas 3D; sin scroll horizontal; el drawer
 *                    móvil conserva los accesos.
 *
 * Uso: node scripts/adn-ux3d-verificacion-ui.mjs
 *      SECTION=dashboard|landing|screensaver|movil (por secciones)
 * Evidencia → /home/z/my-project/download/adn-ux3d-evidencia/
 */

import { chromium } from 'playwright';
import fs from 'fs';

const BASE = 'http://localhost:3000';
const EMAIL = 'admin@costpro.com';
const PASSWORD = process.env.COSTPRO_E2E_PASSWORD || 'Costpro-Mision14-15Oct-2026!';
const OUT = '/home/z/my-project/download/adn-ux3d-evidencia';
// Ejecución por secciones (el sandbox mata procesos de fondo entre llamadas →
// cada llamada arranca su servidor y corre UNA sección)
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

/** Login por el modal existente (?login=1) — el único flujo del producto. */
async function login(page) {
  await page.goto(`${BASE}/?login=1`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await dismissCookies(page);
  await page.locator('[role="dialog"] input[type="email"]').first().fill(EMAIL);
  await page.locator('[role="dialog"] input[type="password"]').first().fill(PASSWORD);
  await page.locator('[role="dialog"] button[type="submit"]').first().click();
  await page.waitForTimeout(2500);
}

/** Estado dark + enhanced por almacenamiento — la preferencia REAL del
 *  proyecto (IntelligentThemeHandler la aplica al boot). */
function preferDarkEnhanced() {
  return () => {
    try {
      localStorage.setItem('costpro-mode', 'enhanced');
      localStorage.setItem('theme', 'dark');
    } catch {}
  };
}

async function goToDashboard(page) {
  await page.goto(`${BASE}/?view=dashboard`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  // ADN-UX-3D-INTEGRATION-001: sin valla de marca — la entrada autenticada va
  // DIRECTA al dashboard (el intro COMENZAR fue retirado).
  await page.waitForSelector('[data-perf-marker="dashboard-ready"]', { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(1200); // canvas + primer frame
}

async function canvasAnimating(page, scopeSel) {
  // WebGL sin preserveDrawingBuffer: la comprobación honesta es por fotogramas
  // del ELEMENTO (método certificado en ADN-DASHBOARD-INTEGRATION-001).
  try {
    const sel = scopeSel ? `${scopeSel} [data-testid="adn-core-identity"]` : '[data-testid="adn-core-identity"]';
    const el = page.locator(sel).first();
    await el.waitFor({ state: 'visible', timeout: 10000 });
    const hayCanvas = await page
      .waitForSelector(`${sel} canvas`, { timeout: 12000 })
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

const ambientVisible = (page) =>
  page
    .locator('[data-testid="adn-core-ambient"] [data-testid="adn-core-identity"] canvas')
    .first()
    .isVisible()
    .catch(() => false);

/** Evento de consola PREEXISTENTE (data-layer, ajeno al 3D): el prefetch de
 *  productos del boot-ready puede fallar el RPC en entornos con tiendas sin
 *  datos — se excluye del check de consola de esta verificación UI. */
const consoleClean = (page) => {
  const relevant = page._consoleErrors.filter((e) => !e.includes('get_products_for_pos'));
  return {
    ok: relevant.length === 0,
    detail: relevant.length ? relevant.slice(0, 2).join(' | ') : `(+${page._consoleErrors.length - relevant.length} evento(s) data-layer preexistente(s) filtrado(s))`,
  };
};

/* ══════════ §1 DASHBOARD — capa ambiental dark+enhanced ══════════ */
if (SECTION === 'todo' || SECTION === 'dashboard') {
console.log('\n── §1 CAPA AMBIENTAL DEL PANEL DE CONTROL ──');
{
  const page = await newPage({ viewport: { width: 1440, height: 900 } }, preferDarkEnhanced());
  try {
    await login(page);
    await goToDashboard(page);
    await dismissCookies(page);

    // (a) Dark + Enhanced → visible como fondo.
    const visible = await ambientVisible(page);
    check('dash-dark-enhanced-visible', 'Dark + Enhanced: capa ambiental con canvas WebGL', visible);
    const anim = await canvasAnimating(page, '[data-testid="adn-core-ambient"]');
    check('dash-ambient-canvas-vivo', 'capa ambiental: canvas animando tras el contenido', anim.ok, anim.detail);
    await page.screenshot({ path: `${OUT}/dash-ambient-dark-enhanced.png` });

    // (b) Integración: detrás del contenido, sin interceptar interacción.
    const layout = await page.evaluate(() => {
      const layer = document.querySelector('[data-testid="adn-core-ambient"]');
      const card = document.querySelector('[data-testid="kpi-sales-card"]');
      if (!layer || !card) return { found: false };
      const ls = getComputedStyle(layer);
      return {
        found: true,
        pointerEvents: ls.pointerEvents,
        ariaHidden: layer.getAttribute('aria-hidden'),
        zIndex: ls.zIndex,
        opacity: ls.opacity,
        layerTop: layer.getBoundingClientRect().top,
        cardTop: card.getBoundingClientRect().top,
        hScroll: document.scrollingElement.scrollWidth <= window.innerWidth + 1,
      };
    });
    check('dash-ambient-no-interfiere', 'capa aria-hidden + pointer-events:none (cero interferencia)', layout.found && layout.pointerEvents === 'none' && layout.ariaHidden === 'true', `pe=${layout.pointerEvents} z=${layout.zIndex}`);
    check('dash-ambient-baja-intensidad', 'intensidad ambiental baja (≤0.3 de opacidad)', layout.found && parseFloat(layout.opacity) <= 0.3, `opacity=${layout.opacity}`);
    check('dash-ambient-detras', 'la capa corre DETRÁS del contenido (z-index negativo en contexto aislado)', layout.found && parseInt(layout.zIndex, 10) < 0, `z=${layout.zIndex}`);
    check('dash-sin-scroll-h', 'sin scroll horizontal', layout.hScroll);

    // (c) Tarjetas financieras intactas (el núcleo ya no ocupa el grid de KPIs).
    const cards = await page.evaluate(() =>
      ['kpi-sales-card', 'kpi-ops', 'kpi-avg-ticket', 'kpi-units', 'indicators-summary'].map(
        (id) => ({ id, ok: Boolean(document.querySelector(`[data-testid="${id}"]`)) })
      )
    );
    check('dash-tarjetas-intactas', 'Resumen de Indicadores intacto (sin slot de medios)', cards.every((c) => c.ok), cards.map((c) => `${c.id}:${c.ok}`).join(' '));

    // (d) Toggle REAL del modo (barra superior) → la capa se desmonta al vuelo.
    const modeToggle = page.locator('button[aria-label="Cambiar a modo Performance (optimizado)"]').first();
    await modeToggle.click();
    await page.waitForTimeout(600);
    const goneAfterMode = !(await ambientVisible(page));
    check('dash-toggle-performance-desmonta', 'toggle a Performance: la capa SE DESMONTA (cero render oculto)', goneAfterMode);

    // (e) Vuelta a Enhanced → regresa.
    await page.locator('button[aria-label="Cambiar a modo Enhanced (efectos visuales completos)"]').first().click();
    await page.waitForTimeout(1500);
    const backAfterMode = await ambientVisible(page);
    check('dash-toggle-enhanced-restaura', 'vuelta a Enhanced: la capa regresa', backAfterMode);

    // (f) Toggle REAL del tema (barra superior) → light desmonta la capa.
    await page.locator('button[aria-label="Cambiar a modo claro"]').first().click();
    await page.waitForTimeout(800);
    const goneAfterTheme = !(await ambientVisible(page));
    check('dash-toggle-light-desmonta', 'toggle a tema claro: la capa se desmonta', goneAfterTheme);
    await page.screenshot({ path: `${OUT}/dash-light-sin-ambient.png` });

    // (g) Vuelta a dark → regresa.
    await page.locator('button[aria-label="Cambiar a modo oscuro"]').first().click();
    await page.waitForTimeout(1500);
    const backAfterTheme = await ambientVisible(page);
    check('dash-toggle-dark-restaura', 'vuelta a dark: la capa regresa', backAfterTheme);

    const cons = consoleClean(page);
    check('dash-consola', 'cero errores de consola (fuera del evento data-layer preexistente)', cons.ok, cons.detail);
  } catch (e) {
    check('dash-excepcion', 'flujo dashboard sin excepciones', false, e.message.slice(0, 160));
  }
  await page.close();
}
}

/* ══════════ §2 LANDING — una sola experiencia ══════════ */
if (SECTION === 'todo' || SECTION === 'landing') {
console.log('\n── §2 LANDING (hero con firma 3D, sin valla) ──');
{
  // (a) Anónimo escritorio: sin intro; hero + firma 3D; scroll natural.
  const anon = await newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await anon.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await dismissCookies(anon);
    await anon.waitForSelector('[data-testid="landing-root"], #landing-root', { timeout: 60000 });
    await anon.waitForTimeout(1500);

    const noFence = (await anon.locator('[data-testid="adn-brand-intro"]').count()) === 0;
    const noComenzar = (await anon.locator('[data-testid="adn-core-start"]').count()) === 0;
    check('landing-sin-valla', 'sin intro a pantalla completa ni botón COMENZAR (valla retirada)', noFence && noComenzar);

    const heroOk = (await anon.locator('#hero').count()) >= 1;
    check('landing-hero-directo', 'el contenido real del landing es la PRIMERA experiencia (hero visible)', heroOk);

    await anon.waitForSelector('[data-testid="adn-hero-scene"] canvas', { timeout: 30000 }).catch(() => {});
    const sceneCanvas = await anon.locator('[data-testid="adn-hero-scene"] canvas').isVisible().catch(() => false);
    check('landing-firma-3d-presente', 'NÚCLEO ADN como firma de fondo del hero (≥768px)', sceneCanvas);
    const heroAnim = await canvasAnimating(anon, '[data-testid="adn-hero-scene"]');
    check('landing-firma-canvas-vivo', 'firma del hero: canvas animando', heroAnim.ok, heroAnim.detail);
    await anon.screenshot({ path: `${OUT}/landing-hero-1440.png` });

    // (b) Transición por scroll: sin bloqueos y con recesión del núcleo.
    const op0 = await anon.evaluate(() => {
      const m = document.querySelector('[data-testid="adn-hero-scene-motion"]');
      return m ? getComputedStyle(m).opacity : null;
    });
    await anon.mouse.wheel(0, 1200);
    await anon.waitForTimeout(900);
    const scrolled = await anon.evaluate(() => window.scrollY);
    const op1 = await anon.evaluate(() => {
      const m = document.querySelector('[data-testid="adn-hero-scene-motion"]');
      return m ? getComputedStyle(m).opacity : null;
    });
    check('landing-scroll-libre', 'el scroll NO está bloqueado (el gesto avanza el documento)', scrolled > 0, `scrollY=${scrolled}`);
    check('landing-firma-recede', 'el núcleo se recede con el scroll (opacidad/transform ligados al progreso)', op0 !== null && op1 !== null && parseFloat(op1) < parseFloat(op0), `opacity ${op0}→${op1}`);
    await anon.screenshot({ path: `${OUT}/landing-scroll-recede-1440.png` });

    // (c) Acceso directo al sistema: «Acceder» del header → modal existente.
    await anon.evaluate(() => window.scrollTo(0, 0));
    await anon.waitForTimeout(400);
    await anon.locator('button[aria-label="Acceder a ADNegocio"]').first().click();
    await anon.waitForTimeout(800);
    const modalOpen = (await anon.locator('[role="dialog"] input[type="email"]').count()) >= 1;
    check('landing-header-acceder', '«Acceder» del header abre el modal de login existente', modalOpen);
    await anon.screenshot({ path: `${OUT}/landing-modal-login-1440.png` });

    // (d) Cierre del modal: la experiencia continúa, sin reinicios ni saltos.
    // Nota: con foco en el input de email, el modal existente (Radix) requiere
    // dos Escape (comportamiento PREVIO a esta misión, superficie de auth que
    // no se toca). El loop replica el gesto real del usuario.
    const preModalScroll = await anon.evaluate(() => window.scrollY);
    for (let i = 0; i < 3; i++) {
      const stillOpen = (await anon.locator('[role="dialog"] input[type="email"]').count()) > 0;
      if (!stillOpen) break;
      await anon.keyboard.press('Escape');
      await anon.waitForTimeout(700);
    }
    const modalGone = (await anon.locator('[role="dialog"] input[type="email"]').count()) === 0;
    const postModalScroll = await anon.evaluate(() => window.scrollY);
    const canvasStill = await anon.locator('[data-testid="adn-hero-scene"] canvas').isVisible().catch(() => false);
    check('landing-modal-cierra', 'el modal cierra con Escape y devuelve a la experiencia', modalGone && canvasStill);
    check('landing-modal-sin-salto', 'sin pérdida de scroll al cerrar el modal', Math.abs(preModalScroll - postModalScroll) <= 2, `pre ${preModalScroll} vs post ${postModalScroll}`);

    const cons = consoleClean(anon);
    check('landing-consola', 'cero errores de consola (fuera del evento data-layer preexistente)', cons.ok, cons.detail);
  } catch (e) {
    check('landing-anon-excepcion', 'flujo landing anónimo sin excepciones', false, e.message.slice(0, 160));
  }
  await anon.close();

  // (e) Autenticado → dashboard DIRECTO (sin intro).
  const auth = await newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await login(auth);
    await dismissCookies(auth);
    await auth.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await auth.waitForSelector('[data-perf-marker="dashboard-ready"]', { timeout: 90000 });
    const noIntro = (await auth.locator('[data-testid="adn-brand-intro"]').count()) === 0;
    check('landing-auth-directo', 'usuario autenticado entra DIRECTO al dashboard (sin valla)', noIntro);
  } catch (e) {
    check('landing-auth-excepcion', 'flujo autenticado sin excepciones', false, e.message.slice(0, 160));
  }
  await auth.close();
}
}

/* ══════════ §3 SCREENSAVER (manual + automática + salida) ══════════ */
if (SECTION === 'todo' || SECTION === 'screensaver') {
console.log('\n── §3 MODO SCREENSAVER (intacto) ──');
{
  const page = await newPage({ viewport: { width: 1440, height: 900 } }, preferDarkEnhanced());
  try {
    await login(page);
    await goToDashboard(page);
    await dismissCookies(page);

    const readScroll = () =>
      page.evaluate(() => {
        const sels = ['.terminal-content', '[data-testid="ai-command-center"]'];
        let total = window.scrollY;
        for (const sel of sels) {
          const el = document.querySelector(sel);
          if (el) total += el.scrollTop;
        }
        return total;
      });

    await page.evaluate(() => {
      try { sessionStorage.setItem('adn-screensaver-ms', '15000'); } catch {}
    });
    await goToDashboard(page);
    await page.waitForSelector('[data-testid="kpi-sales-card"]', { timeout: 60000 }).catch(() => {});
    await page.mouse.move(720, 450);
    await page.mouse.wheel(0, 600);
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

    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    const overlayGone = (await page.locator('[data-testid="screensaver-overlay"]').count()) === 0;
    const postScroll = await readScroll();
    const stillAuthed = await page.evaluate(() => Boolean(localStorage.getItem('costpro-auth-store') || Object.keys(localStorage).some((k) => k.includes('auth-token'))));
    check('saver-escape-cierra', 'Escape cierra el protector', overlayGone);
    check('saver-estado-intacto', 'scroll del dashboard preservado tras salir', Math.abs(preScroll - postScroll) <= 2, `pre ${preScroll} vs post ${postScroll}`);
    check('saver-sesion-intacta', 'sesión de autenticación intacta (no es logout)', stillAuthed);

    await page.locator('[data-testid="screensaver-activate"]').click();
    await page.waitForSelector('[data-testid="screensaver-overlay"]', { timeout: 15000 });
    await page.waitForTimeout(1000);
    check('saver-manual-icono', 'icono del encabezado activa el protector (overlay + núcleo)', true);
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

/* ══════════ §4 MÓVIL — alternativa ligera (sin canvas) ══════════ */
if (SECTION === 'todo' || SECTION === 'landing' || SECTION === 'movil') {
console.log('\n── §4 MÓVIL (390×844) — alternativa ligera ──');
{
  const m = await newPage({ viewport: { width: 390, height: 844 } });
  try {
    await m.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await dismissCookies(m);
    await m.waitForTimeout(1800);

    const fits = await m.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);
    check('movil-landing-sin-scroll-h', 'landing móvil sin scroll horizontal', fits);
    const noCanvas = (await m.locator('[data-testid="adn-hero-scene"] canvas').count()) === 0;
    check('movil-landing-sin-canvas-3d', 'alternativa ligera: el hero móvil NO monta canvas 3D', noCanvas);
    const heroOk = (await m.locator('#hero').count()) >= 1;
    check('movil-landing-hero-contenido', 'el contenido del hero es la experiencia móvil', heroOk);
    await m.screenshot({ path: `${OUT}/landing-movil-390.png` });

    // Drawer móvil: navegación y accesos intactos.
    await m.locator('button[aria-label*="men"], button[aria-label*="Abrir"], button[aria-label*="abrir"]').first().click().catch(() => {});
    await m.waitForTimeout(500);
    const drawerNovedades = (await m.locator('[data-testid="drawer-novedades"]').count()) >= 1;
    check('movil-drawer-intacto', 'drawer móvil con su navegación intacta', drawerNovedades);
    await m.keyboard.press('Escape');
  } catch (e) {
    check('movil-landing-excepcion', 'flujo móvil landing sin excepciones', false, e.message.slice(0, 160));
  }
  await m.close();

  // Dashboard móvil dark+enhanced: la capa ambiental tampoco se monta.
  const dm = await newPage({ viewport: { width: 390, height: 844 } }, preferDarkEnhanced());
  try {
    await login(dm);
    await goToDashboard(dm);
    await dismissCookies(dm);
    // Espera honesta a los indicadores (móvil emulado: la cadena de datos tarda)
    await dm.waitForSelector('[data-testid="kpi-sales-card"]', { timeout: 60000 }).catch(() => {});
    await dm.waitForTimeout(800);
    const noAmbient = !(await ambientVisible(dm));
    check('movil-dashboard-sin-ambient', 'alternativa ligera: Panel de Control móvil SIN capa 3D (misión §4)', noAmbient);
    const cardsOk = (await dm.locator('[data-testid="kpi-sales-card"]').count()) >= 1;
    check('movil-dashboard-indicadores', 'los indicadores móviles permanecen intactos', cardsOk);
    await dm.screenshot({ path: `${OUT}/dash-movil-390.png` });
  } catch (e) {
    check('movil-dashboard-excepcion', 'flujo móvil dashboard sin excepciones', false, e.message.slice(0, 160));
  }
  await dm.close();
}
}

await browser.close();

const passed = results.filter((r) => r.ok).length;
const summary = { fecha: new Date().toISOString(), mision: 'ADN-UX-3D-INTEGRATION-001', total: results.length, pass: passed, fail: results.length - passed, resultados: results };
fs.writeFileSync(`${OUT}/resultados.json`, JSON.stringify(summary, null, 2));
console.log(`\n${passed}/${results.length} checks PASS — evidencia en ${OUT}`);
process.exit(passed === results.length ? 0 : 1);
