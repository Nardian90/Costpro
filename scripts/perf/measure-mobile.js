#!/usr/bin/env node
/**
 * measure-mobile.js — PERF-ADN-MOBILE-001 (ADNEGOCIO-MOBILE-PERF-001)
 * ============================================================================
 * Ejecutor de rendimiento MÓVIL para ADNegocio. Extiende measure-nav.js con
 * emulación de dispositivo Android de gama media:
 *
 *   - Viewports 360×800 (Galaxy S20) y 390×844 (iPhone 12), touch + DPR 2.
 *   - CPU throttling 4× (CDP Emulation.setCPUThrottlingRate).
 *   - Red simulada (CDP Network.emulateNetworkConditions), presets:
 *       · slow4g  — Lighthouse "Slow 4G": 1,6 Mbps ↓ / 750 kbps ↑ / RTT 150 ms
 *       · 3g-slow — DevTools "Slow 3G": 400 kbps ↓ / 400 kbps ↑ / RTT 2000 ms
 *       · none    — sin throttling de red (LAN/caché)
 *   - Métricas por navegación: TTFB, FCP, LCP, CLS, DOM, requests, bytes
 *     transferidos por tipo (JS/CSS/img/font/otro), TBT sintético y tareas
 *     largas (conteo/duración) entre FCP y load+settle.
 *   - Métricas de navegación SPA: desde el TOQUE en el menú real (MobileTabBar
 *     o drawer del sidebar) hasta que la vista presenta contenido utilizable
 *     (marcador por vista) + siguiente frame de pintura (rAF). Indicador
 *     sintético propio: NO es INP (INP requiere distribución real de campo).
 *
 * Escenarios:
 *   landing-cold    — anónimo, 1ª visita (contexto nuevo, caché fría).
 *   landing-warm    — anónimo, 2ª navegación con caché caliente (contexto
 *                     persistente; la 1ª carga se descarta como warm-up).
 *   auth-login      — login REAL por el formulario (/?login=1) del usuario
 *                     indicado y persistencia del storageState en --save-state.
 *   auth-open       — con --state (storageState): apertura del shell
 *                     autenticado (vista inicial) desde contexto nuevo.
 *                     shellReadyMs = aparición del marcador dashboard-ready
 *                     + siguiente frame de pintura, medido EN PÁGINA
 *                     (performance.now() desde navigationStart; INDEPENDIENTE
 *                     del LCP — antes se copiaba el LCP, que NO es el tiempo
 *                     hasta contenido utilizable).
 *   nav:<view>      — con --state: toque en el menú real → vista utilizable.
 *                     Por iteración mide PASO FRÍO (1ª visita al chunk de la
 *                     vista) y PASO CALIENTE (2ª visita, chunk cacheado).
 *                     ⚠️ LCP/FCP/TBT del JSON corresponden al DOCUMENTO
 *                     INICIAL (carga del shell) y el CLS del documento
 *                     ACUMULA los desplazamientos de TODAS las navegaciones
 *                     de la iteración — no son métricas aisladas de la vista.
 *                     Métrica POR TRANSICIÓN: transColdMs/transWarmMs (tap →
 *                     marcador + 1 frame, en página) y transColdCls/
 *                     transWarmCls (layout shifts SIN input reciente dentro
 *                     de la ventana tap→marcador+300ms).
 *   tap:<view>      — con --state: latencia de respuesta táctil de un control
 *                     representativo dentro de la vista (event timing +
 *                     siguiente pintura; indicador sintético, NO INP).
 *
 * Vistas soportadas (clave = view id del shell): dashboard, pos, inventory,
 * reports, financial-statements, ventas (ver VIEWS más abajo).
 *
 * Uso:
 *   node scripts/perf/measure-mobile.js --scenario landing-cold --iter 5 \
 *     --out scripts/perf/results/base-landing.json
 *   node scripts/perf/measure-mobile.js --scenario auth-login --email X --pass Y \
 *     --save-state /tmp/perf-state.json
 *   node scripts/perf/measure-mobile.js --scenario nav:pos --state /tmp/perf-state.json
 *
 * Requiere Playwright + Chromium instalados (misma versión del repo).
 * Salida: JSON a stdout (y a --out si se indica) con mediana/p95/min/max y raw.
 */
'use strict';

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

// ── CLI ─────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = {
    base: 'http://localhost:3000',
    scenario: 'landing-cold',
    viewport: '360x800',
    network: 'slow4g',
    cpu: 4,
    iter: 5,
    settle: 3000,
    timeout: 120000,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (['save-state', 'out', 'state', 'email', 'pass', 'creds', 'scenario', 'base', 'viewport', 'network', 'cpu', 'iter', 'settle', 'timeout'].includes(key)) {
      args[key] = next; i++;
    } else {
      args[key] = true;
    }
  }
  args.cpu = parseFloat(args.cpu);
  args.iter = parseInt(args.iter, 10);
  args.settle = parseInt(args.settle, 10);
  args.timeout = parseInt(args.timeout, 10);
  // Normalización kebab→camel de los flags compuestos.
  if (args['save-state']) args.saveState = args['save-state'];
  return args;
}

// ── Presets de red (documentados: latencia + ancho de banda) ────────────────

const NETWORK_PRESETS = {
  slow4g: {
    // Lighthouse "Slow 4G" (throttling simulado estándar de mobile lab)
    down: (1.6 * 1024 * 1024) / 8, // 1,6 Mbps → 209.715 B/s
    up: (750 * 1024) / 8,           // 750 kbps → 96.000 B/s
    latency: 150,                   // RTT 150 ms
    label: 'Slow 4G (Lighthouse): 1,6 Mbps ↓ / 750 kbps ↑ / RTT 150 ms',
  },
  '3g-slow': {
    // DevTools "Slow 3G" (peor caso: redes cubanas con congestión)
    down: (400 * 1024) / 8, // 51.200 B/s
    up: (400 * 1024) / 8,
    latency: 2000,
    label: 'Slow 3G (DevTools): 400 kbps ↓ / 400 kbps ↑ / RTT 2000 ms',
  },
  none: null,
};

// ── Vistas: ruta de taps reales + marcador de contenido utilizable ──────────
// tapPath: pasos desde el shell autenticado. Cada paso es:
//   { via: 'tab',    label } → botón del MobileTabBar inferior (aria-label = label)
//   { via: 'drawer', label } → abre el drawer con la hamburguesa del Header y
//                              toca el ítem del sidebar (aria-label = label).
//   { via: 'expand', label } → con el drawer ABIERTO, toca el grupo para
//                              expandir su submenú (aria-label = label).
// marker: selector cuyo primer match visible = contenido utilizable de la vista.
//   · dashboard → data-gated (KPIs cargados, no solo chrome)
//   · resto     → raíz de contenido de la vista (chunk + montaje)
// probeTap: control interactivo representativo para el escenario tap:<view>.

const VIEWS = {
  dashboard: {
    label: 'Inicio',
    tapPath: [{ via: 'mas', label: 'Inicio' }],
    marker: '[data-perf-marker="dashboard-ready"]',
    probeTap: null,
  },
  pos: {
    label: 'Vender (POS)',
    tapPath: [{ via: 'tab', label: 'Vender' }],
    marker: '[data-perf-marker="pos-ready"]',
    probeTap: {
      name: 'POS: abrir búsqueda de productos',
      // Entrada de búsqueda inline del POS (POSAutocomplete): id estable
      // (el aria-label es dependiente del modo de búsqueda: nombre vs SKU).
      selector: '[data-perf-marker="pos-ready"] #pos-search-input',
      waitFor: 'input:focus, [role="dialog"], [role="listbox"]',
    },
  },
  inventory: {
    label: 'Inventario',
    tapPath: [{ via: 'tab', label: 'Inventario' }],
    marker: '[data-perf-marker="inventory-ready"]',
    probeTap: {
      name: 'Inventario: abrir filtros de búsqueda',
      selector: '[aria-label="Configurar filtros de búsqueda"]',
      waitFor: '[role="dialog"], [role="menu"], input:focus',
    },
  },
  'sales-hub': {
    label: 'Ventas (hub)',
    tapPath: [{ via: 'mas', label: 'Opciones' }],
    marker: '[data-perf-marker="sales-hub-ready"]',
    probeTap: null,
  },
  reports: {
    label: 'Reportes',
    tapPath: [{ via: 'mas', label: 'Reportes' }],
    marker: '[data-perf-marker="reports-ready"]',
    probeTap: null,
  },
  'financial-statements': {
    label: 'Estados Financieros',
    tapPath: [{ via: 'mas', label: 'Estados Financieros' }],
    marker: '[data-testid="financial-statements-view"]',
    probeTap: null,
  },
};

// ── Estadística ─────────────────────────────────────────────────────────────

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const p95 = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)];
};
const sum = (arr) => arr.reduce((a, b) => a + b, 0);

// ── Contexto móvil + CDP ─────────────────────────────────────────────────────

function parseViewport(vp) {
  const m = /^(\d+)x(\d+)$/.exec(vp || '');
  if (!m) throw new Error(`Viewport inválido: ${vp} (esperado 360x800)`);
  return { width: parseInt(m[1], 10), height: parseInt(m[2], 10) };
}

async function newMobileContext(browser, opts) {
  const { viewport, state } = opts;
  const ctx = await browser.newContext({
    viewport,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2, // Android gama media típico
    ...(state ? { storageState: state } : {}),
  });
  await ctx.addInitScript(() => {
    // Recolector temprano (document start): tareas largas + event timing.
    window.__perfLT = [];
    window.__perfEvents = [];
    // PERF-ADN-MOBILE-001 (cierre): bitácora de layout shifts con marca de
    // tiempo — permite CLS POR TRANSICIÓN (ventana tap→marcador) además del
    // CLS acumulado del documento que ya calcula harvestNavMetrics().
    window.__perfShifts = [];
    // PrimerAppearance/paint de los marcadores data-perf-marker: medido en
    // página (performance.now() relativo a navigationStart), INDEPENDIENTE
    // del LCP (no usa PerformanceObserver de LCP). Resolución ±1 frame por
    // el debounce de rAF (sobrecargo bajo del escaneo por mutación).
    window.__markers = {};
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          window.__perfLT.push({ start: e.startTime, dur: e.duration });
        }
      }).observe({ type: 'longtask', buffered: true });
    } catch { /* longtask no soportado */ }
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          const ev = e;
          window.__perfEvents.push({
            name: ev.name, start: ev.startTime, dur: ev.duration,
            processingStart: ev.processingStart,
          });
        }
      }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
    } catch { /* event timing no soportado */ }
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          if (!e.hadRecentInput) window.__perfShifts.push({ v: e.value, t: e.startTime });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch { /* layout-shift no soportado */ }
    const stampPaint = (rec) => requestAnimationFrame(() => { rec.paintedAt = performance.now(); });
    const scan = () => {
      const els = document.querySelectorAll('[data-perf-marker],[data-testid="financial-statements-view"]');
      for (const el of els) {
        const name = el.getAttribute('data-perf-marker') || 'financial-statements-view';
        if (!window.__markers[name]) {
          const rec = { appearedAt: performance.now() };
          window.__markers[name] = rec;
          stampPaint(rec);
        }
      }
    };
    let pending = false;
    const scanDebounced = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; scan(); });
    };
    const start = () => {
      new MutationObserver(scanDebounced).observe(document.documentElement, { childList: true, subtree: true });
      scan();
    };
    if (document.documentElement) start();
    else document.addEventListener('readystatechange', start, { once: true });
  });
  return ctx;
}

async function applyThrottling(page, { cpu, network }) {
  const cdp = await page.context().newCDPSession(page);
  if (cpu && cpu > 1) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  }
  const preset = NETWORK_PRESETS[network];
  if (preset) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: preset.latency,
      downloadThroughput: preset.down,
      uploadThroughput: preset.up,
    });
  }
  return cdp;
}

// ── Recolección de transferencia por tipo ────────────────────────────────────

function attachTransferTracker(page) {
  const acc = {
    requests: 0, failed: 0, transferBytes: 0, jsBytes: 0, cssBytes: 0,
    imgBytes: 0, fontBytes: 0, otherBytes: 0, supabase: 0, appServer: 0,
  };
  page.on('response', async (res) => {
    acc.requests++;
    const url = res.url();
    if (/\.supabase\.co/.test(url)) acc.supabase++;
    else acc.appServer++;
    if (res.status() >= 400) {
      acc.errors = acc.errors || [];
      if (acc.errors.length < 60) acc.errors.push(`${res.status()} ${url.split('?')[0].slice(0, 140)}`);
    }
    try {
      const body = await res.body();
      const n = body.length;
      acc.transferBytes += n;
      const ct = (res.headers()['content-type'] || '').toLowerCase();
      if (ct.includes('javascript')) acc.jsBytes += n;
      else if (ct.includes('css')) acc.cssBytes += n;
      else if (ct.startsWith('image/')) acc.imgBytes += n;
      else if (ct.includes('font')) acc.fontBytes += n;
      else acc.otherBytes += n;
    } catch { /* body no disponible (stream/cache) */ }
  });
  page.on('requestfailed', (req) => {
    acc.failed++;
    acc.failedUrls = acc.failedUrls || [];
    if (acc.failedUrls.length < 60) {
      const at = acc.t0 ? `+${Date.now() - acc.t0}ms` : '';
      acc.failedUrls.push(`${at} ${req.failure()?.errorText} ${req.url().split('?')[0].slice(0, 140)}`);
    }
  });
  return acc;
}

// ── Métricas de navegación (in-page) ─────────────────────────────────────────

async function harvestNavMetrics(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        let lcp = 0, cls = 0;
        try {
          new PerformanceObserver((l) => {
            const es = l.getEntries();
            if (es.length) lcp = es[es.length - 1].startTime;
          }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          if (!e.hadRecentInput) {
            cls += e.value;
            // PERF-ADN-MOBILE-001: atribución de la fuente del shift (diagnóstico CLS)
            try {
              const src = (e.sources || []).find((s) => s.node) || null;
              window.__clsSources = window.__clsSources || [];
              window.__clsSources.push({
                value: Number(e.value.toFixed(4)),
                at: Math.round(e.startTime),
                node: src?.node ? (src.node.nodeName + (src.node.id ? '#' + src.node.id : '') + ' ' + String(src.node.className || '').slice(0, 80)) : null,
              });
            } catch { /* noop */ }
          }
        }
      }).observe({ type: 'layout-shift', buffered: true });
        } catch { /* sin buffered support */ }
        setTimeout(() => {
          const nav = performance.getEntriesByType('navigation')[0] || {};
          const paint = performance.getEntriesByType('paint');
          const fcpEntry = paint.find((p) => p.name === 'first-contentful-paint');
          const lt = (window.__perfLT || []);
          const fcp = fcpEntry ? fcpEntry.startTime : 0;
          const end = Math.min((nav.loadEventEnd || 0) + 3000, performance.now());
          // TBT sintético: bloqueo (dur-50) de tareas largas entre FCP y load+3s
          const inWindow = lt.filter((t) => t.start + t.dur > fcp && t.start < end);
          const tbt = inWindow.reduce((a, t) => a + Math.max(0, t.dur - 50), 0);
          const resources = performance.getEntriesByType('resource').map((r) => ({
            name: r.name.split('?')[0],
            type: r.initiatorType,
            start: Math.round(r.startTime),
            dur: Math.round(r.duration),
            size: r.transferSize,
          }));
          resolve({
            ttfb: Math.round(nav.responseStart || 0),
            fcp: Math.round(fcp),
            lcp: Math.round(lcp),
            cls: Number(cls.toFixed(4)),
            clsSources: (window.__clsSources || []).slice(0, 10),
            domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
            loadEvent: Math.round(nav.loadEventEnd || 0),
            domSize: document.getElementsByTagName('*').length,
            longTasks: inWindow.length,
            longTasksMax: inWindow.length ? Math.round(Math.max(...inWindow.map((t) => t.dur))) : 0,
            tbtSyntheticMs: Math.round(tbt),
            resources,
          });
        }, 50);
      })
  );
}

/** Espera a que la página estabilice (load + settle) para LCP/CLS finales. */
async function waitSettled(page, timeoutMs, settleMs) {
  await page.waitForLoadState('load', { timeout: timeoutMs });
  await page.waitForTimeout(settleMs);
}

// ── Taps de navegación real ──────────────────────────────────────────────────

const HAMBURGER = '[aria-label="Abrir menú lateral"]';
const DRAWER_CLOSE = '[aria-label="Cerrar menú"]';

/**
 * El banner de consentimiento (fixed, z-50) intercepta los pointer events de
 * la barra inferior — mismo patrón que dismissCookieConsent de e2e/fixtures.
 */
async function dismissCookieConsent(page) {
  const banner = page.locator('[aria-label="Consentimiento de cookies"]');
  if (await banner.isVisible({ timeout: 2500 }).catch(() => false)) {
    await page.locator('[aria-label="Rechazar cookies opcionales"]').tap().catch(() => {});
    await banner.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
  }
}

/** Abre el drawer (idempotente) y espera su render. */
async function openDrawer(page) {
  const close = page.locator(DRAWER_CLOSE).first();
  if (!(await close.isVisible({ timeout: 1200 }).catch(() => false))) {
    await page.locator(HAMBURGER).first().tap();
  }
  await close.waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(450); // animación de apertura
}

/** Cierra el drawer (idempotente). */
async function closeDrawer(page) {
  const close = page.locator(DRAWER_CLOSE).first();
  if (await close.isVisible({ timeout: 1200 }).catch(() => false)) {
    await close.tap().catch(async () => { await page.keyboard.press('Escape'); });
    await close.waitFor({ state: 'hidden', timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(350);
  }
}

async function tapViewPath(page, view) {
  for (const step of view.tapPath) {
    if (step.via === 'tab') {
      await closeDrawer(page); // el tab bar inferior queda bajo el drawer abierto
      const tab = page
        .locator(`nav[aria-label="Navegación principal mobile"] button[aria-label="${step.label}"]`)
        .first();
      await tab.waitFor({ state: 'visible', timeout: 15000 });
      await tab.tap();
    } else if (step.via === 'mas') {
      // Hoja "Más" del MobileTabBar: árbol completo de módulos (navegación móvil real).
      await closeDrawer(page);
      const mas = page.locator(
        'nav[aria-label="Navegación principal mobile"] button[aria-label="Más"]',
      ).first();
      await mas.waitFor({ state: 'visible', timeout: 15000 });
      await mas.tap();
      const item = page.getByRole('button', { name: step.label, exact: true }).last();
      await item.waitFor({ state: 'visible', timeout: 15000 });
      await item.tap();
      await page.waitForTimeout(350); // cierre de la hoja
    } else if (step.via === 'drawer') {
      await openDrawer(page);
      const item = page.locator(`[aria-label="${step.label}"]`).first();
      await item.waitFor({ state: 'visible', timeout: 15000 });
      await item.tap();
      await page.waitForTimeout(350); // animación de cierre del drawer
    } else if (step.via === 'drawer-open') {
      await openDrawer(page);
    } else if (step.via === 'expand') {
      // Con el drawer abierto: expandir el grupo/submenú.
      const group = page.locator(`[aria-label="${step.label}"]`).first();
      await group.waitFor({ state: 'visible', timeout: 15000 });
      if ((await group.getAttribute('aria-expanded')) !== 'true') {
        await group.tap();
        await page.waitForTimeout(300);
      }
    } else if (step.via === 'item') {
      // Ítem dentro del drawer ya abierto.
      const item = page.locator(`[aria-label="${step.label}"]`).first();
      await item.waitFor({ state: 'visible', timeout: 15000 });
      await item.tap();
      await page.waitForTimeout(350);
    } else {
      throw new Error(`Paso de tap desconocido: ${JSON.stringify(step)}`);
    }
  }
}

/** t0 en la línea de tiempo de la página, justo antes del tap. */
async function pageNow(page) {
  return page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(performance.now()))));
}

// PERF-ADN-MOBILE-001 (cierre): nombre lógico del marcador a partir de su
// selector ([data-perf-marker="X"] → X; [data-testid="Y"] → Y).
function markerNameOf(selector) {
  const m = selector.match(/data-perf-marker="([^"]+)"/) || selector.match(/data-testid="([^"]+)"/);
  if (!m) throw new Error(`Selector de marcador no soportado para medición en página: ${selector}`);
  return m[1];
}

/** {
  appearedAt, paintedAt } del marcador (performance.now() en página) o null. */
async function readMarker(page, name) {
  return page.evaluate((n) => {
    const rec = window.__markers && window.__markers[n];
    if (!rec) return null;
    return { appearedAt: Math.round(rec.appearedAt), paintedAt: Math.round(rec.paintedAt || rec.appearedAt) };
  }, name);
}

/** Borra el registro del marcador para poder medir una NUEVA aparición
 *  (el elemento se remonta en cada switch de vista → se re-detecta). */
async function resetMarker(page, name) {
  await page.evaluate((n) => { if (window.__markers) delete window.__markers[n]; }, name);
}

/** CLS por transición: suma de layout shifts sin input reciente dentro de
 *  la ventana [fromMs, toMs] (performance.now() en página). */
async function shiftsInWindow(page, fromMs, toMs) {
  return page.evaluate(({ from, to }) => {
    const inWin = (window.__perfShifts || []).filter((s) => s.t >= from && s.t <= to);
    return {
      cls: Number(inWin.reduce((a, s) => a + s.v, 0).toFixed(4)),
      count: inWin.length,
    };
  }, { from: fromMs, to: toMs });
}

// ── Escenarios ───────────────────────────────────────────────────────────────

async function runLanding(args, warm) {
  const browser = await chromium.launch();
  const viewport = parseViewport(args.viewport);
  const results = [];
  for (let i = 0; i < args.iter; i++) {
    const ctx = await newMobileContext(browser, { viewport });
    const page = await ctx.newPage();
    await applyThrottling(page, args);
    const acc = attachTransferTracker(page);
    if (warm) {
      // Warm-up (descartado): llena la caché HTTP del contexto.
      await page.goto(args.base, { waitUntil: 'load', timeout: args.timeout });
      await page.waitForTimeout(args.settle);
      // Reiniciar el tracker: el warm-up NO cuenta en la medición.
      for (const k of Object.keys(acc)) {
        if (typeof acc[k] === 'number') acc[k] = 0;
        else if (Array.isArray(acc[k])) acc[k] = [];
      }
    }
    const t0 = Date.now();
    acc.t0 = t0;
    await page.goto(args.base, { waitUntil: 'load', timeout: args.timeout });
    await waitSettled(page, args.timeout, args.settle);
    const m = await harvestNavMetrics(page);
    results.push({ iteration: i + 1, wallClockMs: Date.now() - t0, ...m, transfer: { ...acc } });
    await ctx.close();
  }
  await browser.close();
  return results;
}

async function runAuthLogin(args) {
  // Credenciales: --email/--pass o --creds (JSON de perf-provision-e2e.ts).
  if (args.creds && !args.email) {
    const c = JSON.parse(fs.readFileSync(args.creds, 'utf-8'));
    args.email = c.admin?.email || c.email;
    args.pass = c.admin?.password || c.password;
  }
  if (!args.email || !args.pass) throw new Error('auth-login requiere --email/--pass o --creds (archivo de perf-provision-e2e.ts)');
  const browser = await chromium.launch();
  const viewport = parseViewport(args.viewport);
  const ctx = await newMobileContext(browser, { viewport });
  const page = await ctx.newPage();
  await applyThrottling(page, { cpu: 1, network: 'none' }); // login sin throttle: solo se mide la persistencia del estado
  await page.goto(`${args.base}/?login=1`, { waitUntil: 'load', timeout: args.timeout });
  await dismissCookieConsent(page); // el banner intercepta el formulario
  await page.locator('#email').fill(args.email);
  await page.locator('#password').fill(args.pass);
  await page.getByRole('button', { name: 'Entrar al sistema' }).click();
  await page.locator('[aria-label="Cerrar sesión"]').first().waitFor({ state: 'visible', timeout: 60000 });
  // Espera al marcador de la vista inicial (dashboard) para asegurar shell usable
  const view = VIEWS.dashboard;
  await page.locator(view.marker).first().waitFor({ state: 'visible', timeout: 60000 }).catch(() => { /* marcador no disponible: el shell visible basta */ });
  if (args.saveState) {
    await ctx.storageState({ path: args.saveState });
    process.stderr.write(`storageState → ${args.saveState}\n`);
  }
  await ctx.close();
  await browser.close();
  return [{ ok: true }];
}

async function runAuthOpen(args) {
  if (!args.state) throw new Error('auth-open requiere --state (storageState)');
  const browser = await chromium.launch();
  const viewport = parseViewport(args.viewport);
  const results = [];
  for (let i = 0; i < args.iter; i++) {
    const ctx = await newMobileContext(browser, { viewport, state: args.state });
    const page = await ctx.newPage();
    await applyThrottling(page, args);
    const acc = attachTransferTracker(page);
    const t0 = Date.now();
    acc.t0 = t0;
    await page.goto(args.base, { waitUntil: 'load', timeout: args.timeout });
    const view = VIEWS.dashboard;
    await page.locator(view.marker).first().waitFor({ state: 'visible', timeout: args.timeout });
    await dismissCookieConsent(page); // el banner tapa la barra inferior
    await waitSettled(page, args.timeout, args.settle);
    const m = await harvestNavMetrics(page);
    // PERF-ADN-MOBILE-001 (cierre): tiempo real hasta contenido utilizable =
    // aparición del marcador dashboard-ready (KPIs cargados) + siguiente
    // frame de pintura, medido EN PÁGINA (performance.now() desde
    // navigationStart). Antes se copiaba m.lcp — NO es lo mismo: el LCP es
    // el elemento más grande visible (puede dispararse antes/después del
    // contenido utilizable). Ahora es independiente del LCP por construcción.
    const marker = await readMarker(page, markerNameOf(view.marker));
    const markerReadyMs = marker ? marker.appearedAt : null;
    const markerPaintMs = marker ? marker.paintedAt : null;
    const shellReadyMs = markerPaintMs; // contenido utilizable = marcador pintado
    results.push({
      iteration: i + 1, wallClockMs: Date.now() - t0,
      shellReadyMs, markerReadyMs, markerPaintMs,
      ...m, transfer: { ...acc },
    });
    await ctx.close();
  }
  await browser.close();
  return results;
}

// ADNEGOCIO-DATA-PERF-002: apertura autenticada con CACHÉ HTTP CALIENTE.
// Misma semántica de shellReadyMs que auth-open (marcador dashboard-ready +
// siguiente frame, medido en página), pero el contexto se calienta ANTES de
// medir: la 1ª navegación (descartada) llena la caché HTTP del contexto y
// espera el marcador; después se recarga y SOLO ESA recarga se mide.
// Aísla el efecto de "datos + JS ya cacheados" (caliente) frente a auth-open
// (frío: contexto nuevo sin caché por iteración).
async function runAuthOpenWarm(args) {
  if (!args.state) throw new Error('auth-open-warm requiere --state (storageState)');
  const browser = await chromium.launch();
  const viewport = parseViewport(args.viewport);
  const results = [];
  for (let i = 0; i < args.iter; i++) {
    const ctx = await newMobileContext(browser, { viewport, state: args.state });
    const page = await ctx.newPage();
    await applyThrottling(page, args);
    const acc = attachTransferTracker(page);
    // Warm-up (descartado): llena la caché HTTP del contexto autenticado.
    await page.goto(args.base, { waitUntil: 'load', timeout: args.timeout });
    await page.locator(VIEWS.dashboard.marker).first().waitFor({ state: 'visible', timeout: args.timeout });
    await page.waitForTimeout(args.settle);
    for (const k of Object.keys(acc)) {
      if (typeof acc[k] === 'number') acc[k] = 0;
      else if (Array.isArray(acc[k])) acc[k] = [];
    }
    // Recarga medida: mismo documento, caché caliente.
    const t0 = Date.now();
    acc.t0 = t0;
    await page.reload({ waitUntil: 'load', timeout: args.timeout });
    const view = VIEWS.dashboard;
    await page.locator(view.marker).first().waitFor({ state: 'visible', timeout: args.timeout });
    await dismissCookieConsent(page);
    await waitSettled(page, args.timeout, args.settle);
    const m = await harvestNavMetrics(page);
    const marker = await readMarker(page, markerNameOf(view.marker));
    const markerReadyMs = marker ? marker.appearedAt : null;
    const markerPaintMs = marker ? marker.paintedAt : null;
    const shellReadyMs = markerPaintMs;
    results.push({
      iteration: i + 1, wallClockMs: Date.now() - t0,
      shellReadyMs, markerReadyMs, markerPaintMs,
      ...m, transfer: { ...acc },
    });
    await ctx.close();
  }
  await browser.close();
  return results;
}

async function runNav(args, viewKey) {
  if (!args.state) throw new Error(`nav:${viewKey} requiere --state (storageState)`);
  const view = VIEWS[viewKey];
  if (!view) throw new Error(`Vista desconocida: ${viewKey} (soportadas: ${Object.keys(VIEWS).join(', ')})`);
  const browser = await chromium.launch();
  const viewport = parseViewport(args.viewport);
  const results = [];
  for (let i = 0; i < args.iter; i++) {
    const ctx = await newMobileContext(browser, { viewport, state: args.state });
    const page = await ctx.newPage();
    await applyThrottling(page, args);
    const acc = attachTransferTracker(page);
    acc.t0 = Date.now();
    await page.goto(args.base, { waitUntil: 'load', timeout: args.timeout });
    // Shell autenticado listo (marcador del dashboard = vista inicial)
    await page.locator(VIEWS.dashboard.marker).first().waitFor({ state: 'visible', timeout: args.timeout });
    await dismissCookieConsent(page); // el banner tapa la barra inferior
    await page.waitForTimeout(500);

    // PERF-ADN-MOBILE-001 (cierre): medición POR TRANSICIÓN. Los LCP/FCP/
    // TBT/CLS de harvestNavMetrics (abajo) corresponden al DOCUMENTO inicial
    // de la iteración (carga del shell) y el CLS ACUMULA los desplazamientos
    // de TODAS las navegaciones de la iteración — NO son métricas aisladas
    // de cada vista. Por cada transición se mide ahora: tap → aparición del
    // marcador de la vista + siguiente frame (en página) y los layout shifts
    // de ESA ventana (sin input reciente).
    const mName = markerNameOf(view.marker);
    const dashName = markerNameOf(VIEWS.dashboard.marker);

    // PASO FRÍO: 1ª visita al chunk de la vista (descarga + montaje)
    const t0cold = await pageNow(page);
    await resetMarker(page, mName);
    await tapViewPath(page, view);
    await page.locator(view.marker).first().waitFor({ state: 'visible', timeout: args.timeout });
    const t1cold = await pageNow(page);
    const navColdMs = Math.round(t1cold - t0cold);
    const coldMarker = await readMarker(page, mName);
    const coldPaint = coldMarker ? coldMarker.paintedAt : t1cold;
    const transColdMs = coldMarker ? Math.round(coldPaint - t0cold) : null;
    const transColdCls = await shiftsInWindow(page, t0cold, coldPaint + 300);

    // Volver a la vista inicial para el paso caliente
    await page.waitForTimeout(400);
    await resetMarker(page, dashName);
    await tapViewPath(page, VIEWS.dashboard);
    await page.locator(VIEWS.dashboard.marker).first().waitFor({ state: 'visible', timeout: args.timeout });
    await page.waitForTimeout(400);

    // PASO CALIENTE: chunk cacheado, solo montaje + datos
    const t0warm = await pageNow(page);
    await resetMarker(page, mName);
    await tapViewPath(page, view);
    await page.locator(view.marker).first().waitFor({ state: 'visible', timeout: args.timeout });
    const t1warm = await pageNow(page);
    const navWarmMs = Math.round(t1warm - t0warm);
    const warmMarker = await readMarker(page, mName);
    const warmPaint = warmMarker ? warmMarker.paintedAt : t1warm;
    const transWarmMs = warmMarker ? Math.round(warmPaint - t0warm) : null;
    const transWarmCls = await shiftsInWindow(page, t0warm, warmPaint + 300);

    await waitSettled(page, args.timeout, args.settle);
    const m = await harvestNavMetrics(page);
    results.push({
      iteration: i + 1,
      navColdMs,
      navWarmMs,
      transColdMs,
      transWarmMs,
      transColdCls: transColdCls.cls,
      transColdShifts: transColdCls.count,
      transWarmCls: transWarmCls.cls,
      transWarmShifts: transWarmCls.count,
      ...m,
      transfer: { ...acc },
    });
    await ctx.close();
  }
  await browser.close();
  return results;
}

async function runTap(args, viewKey) {
  if (!args.state) throw new Error(`tap:${viewKey} requiere --state (storageState)`);
  const view = VIEWS[viewKey];
  if (!view || !view.probeTap) {
    throw new Error(`tap:<view> sin sonda calibrada para '${viewKey}'`);
  }
  const browser = await chromium.launch();
  const viewport = parseViewport(args.viewport);
  const results = [];
  for (let i = 0; i < args.iter; i++) {
    const ctx = await newMobileContext(browser, { viewport, state: args.state });
    const page = await ctx.newPage();
    await applyThrottling(page, args);
    await page.goto(args.base, { waitUntil: 'load', timeout: args.timeout });
    await page.locator(VIEWS.dashboard.marker).first().waitFor({ state: 'visible', timeout: args.timeout });
    await dismissCookieConsent(page); // el banner tapa la barra inferior
    await tapViewPath(page, view);
    await page.locator(view.marker).first().waitFor({ state: 'visible', timeout: args.timeout });
    await page.waitForTimeout(800);

    // Sonda de interacción: tap → cambio de DOM → siguiente pintura (rAF)
    const t0 = await pageNow(page);
    await page.locator(view.probeTap.selector).first().tap();
    await page.locator(view.probeTap.waitFor).first().waitFor({ state: 'visible', timeout: 15000 });
    const t1 = await pageNow(page);
    const events = await page.evaluate(() => (window.__perfEvents || []).slice(-8));
    results.push({
      iteration: i + 1,
      probe: view.probeTap.name,
      tapResponseMs: Math.round(t1 - t0),
      eventTiming: events,
    });
    await ctx.close();
  }
  await browser.close();
  return results;
}

// ── Agregación ───────────────────────────────────────────────────────────────

function aggregate(results) {
  const keys = Object.keys(results[0] || {}).filter(
    (k) => typeof results[0][k] === 'number'
  );
  const agg = {};
  for (const k of keys) {
    const vals = results.map((r) => r[k]);
    agg[k] = { median: median(vals), p95: p95(vals), min: Math.min(...vals), max: Math.max(...vals), values: vals };
  }
  return agg;
}

// ── Main ─────────────────────────────────────────────────────────────────────

(async () => {
  const args = parseArgs(process.argv);
  const netPreset = NETWORK_PRESETS[args.network];
  const meta = {
    tool: 'scripts/perf/measure-mobile.js',
    scenario: args.scenario,
    url: args.base,
    viewport: args.viewport,
    dpr: 2,
    touch: true,
    cpuThrottle: args.cpu,
    network: netPreset ? netPreset.label : 'sin throttling de red',
    networkKey: args.network,
    settleMs: args.settle,
    iter: args.iter,
    note: 'Emulación Chromium — NO es un teléfono físico. TBT es sintético (lab). nav*/tap* son indicadores sintéticos propios, NO Core Web Vitals de campo. En nav:* los LCP/FCP/TBT corresponden AL DOCUMENTO INICIAL de la iteración (carga del shell) y el CLS del documento ACUMULA los desplazamientos de todas las navegaciones dentro de la iteración — las métricas aisladas por transición son transColdMs/transWarmMs y transColdCls/transWarmCls (ventana tap→marcador+1 frame). En auth-open shellReadyMs = aparición del marcador dashboard-ready + siguiente frame (medido en página, independiente del LCP).',
    startedAt: new Date().toISOString(),
  };

  let results;
  if (args.scenario === 'landing-cold') results = await runLanding(args, false);
  else if (args.scenario === 'landing-warm') results = await runLanding(args, true);
  else if (args.scenario === 'auth-login') results = await runAuthLogin(args);
  else if (args.scenario === 'auth-open') results = await runAuthOpen(args);
  else if (args.scenario === 'auth-open-warm') results = await runAuthOpenWarm(args);
  else if (args.scenario.startsWith('nav:')) results = await runNav(args, args.scenario.slice(4));
  else if (args.scenario.startsWith('tap:')) results = await runTap(args, args.scenario.slice(4));
  else throw new Error(`Escenario desconocido: ${args.scenario}`);

  const out = { meta, aggregate: results.length && typeof results[0] === 'object' ? aggregate(results) : null, raw: results };
  const json = JSON.stringify(out, null, 2);
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, json);
    process.stderr.write(`→ ${args.out}\n`);
  }
  process.stdout.write(json + '\n');
})().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
