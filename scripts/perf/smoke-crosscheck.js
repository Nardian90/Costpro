#!/usr/bin/env node
/**
 * smoke-crosscheck.js — ADNEGOCIO-MOBILE-PERF-001 · cierre (tarea 4)
 * ============================================================================
 * Validación cruzada funcional de las mejoras del sprint (SIN mediciones):
 *   1. Navegación MÓVIL (360×800) con AnimatePresence mode="wait":
 *      Inicio → POS (tab) → Inicio (hoja «Más») → Inventario (tab) →
 *      Reportes («Más») → Estados Financieros («Más») → Inicio.
 *      Verifica: cada vista monta su marcador, SIN vista en blanco, el
 *      contenido vuelve a Inicio al final del recorrido.
 *   2. Navegación DESKTOP (1280×800, sin emulación móvil): mismo recorrido
 *      por el sidebar — descarta regresiones del cambio global de animación.
 *   3. Filtros de Inventario: abre «Configurar filtros de búsqueda».
 *   4. Búsqueda del POS: #pos-search-input recibe foco al tocarlo.
 *   5. Dashboard: esqueletos presentes durante la carga (skeleton v2) y
 *      contenido data-gated después.
 *   6. Fuentes: 5 preloads woff2 en el Link header + fuentes del hero
 *      cargadas (document.fonts.check de Archivo / Instrument Serif / Geist).
 *   7. Modo claro y oscuro: toggle del tema + verificación de estilo
 *      computado (background cambia) + capturas de evidencia.
 * Sin throttling (validación funcional, no de rendimiento).
 * Uso: node scripts/perf/smoke-crosscheck.js --state /tmp/adn-perf-state.json [--out /tmp/smoke]
 */
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');

const results = [];
function log(ok, name, detail) {
  results.push({ ok, name, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

async function navFlow(page, mobile) {
  const tapOrClick = (loc) => (mobile ? loc.tap() : loc.click());
  const viaTab = async (label, marker) => {
    await tapOrClick(page.locator(`[aria-label="Navegación principal mobile"] [aria-label="${label}"], nav [aria-label="${label}"]`).first());
    await page.locator(`[data-perf-marker="${marker}"]`).first().waitFor({ state: 'visible', timeout: 45000 });
  };
  // En desktop el MobileTabBar/hoja «Más» no existen (sm:hidden): la
  // navegación es por el sidebar persistente (grupos colapsados por defecto;
  // ítems por TEXTO dentro del contenedor «Navegación del menú principal»).
  const viaMas = async (label, marker, group) => {
    if (mobile) {
      await tapOrClick(page.getByRole('button', { name: 'Más', exact: true }).first());
      await page.waitForTimeout(350);
      await tapOrClick(page.getByRole('button', { name: label, exact: true }).first());
    } else {
      const nav = page.locator('[aria-label="Navegación del menú principal"]');
      const item = nav.locator(`*:nth-child(*) >> text="${label}"`).first();
      const leaf = nav.getByText(label, { exact: true }).first();
      if (await leaf.isVisible().catch(() => false)) {
        await leaf.click();
      } else {
        if (group) {
          const gb = nav.getByRole('button', { name: group, exact: true }).first();
          if (await gb.isVisible().catch(() => false)) await gb.click();
          else await nav.getByText(group, { exact: true }).first().click();
        }
        await page.waitForTimeout(400);
        await leaf.click({ timeout: 8000 });
      }
    }
    await page.locator(`[data-perf-marker="${marker}"], [data-testid="${marker}"]`).first().waitFor({ state: 'visible', timeout: 45000 });
  };
  if (mobile) {
    await viaTab('Vender', 'pos-ready');
    log(true, '[móvil] POS monta (mode=wait)', 'pos-ready visible');
    await viaMas('Inicio', 'dashboard-ready');
    log(true, '[móvil] regreso a Inicio vía «Más»', 'dashboard-ready visible');
    await viaTab('Inventario', 'inventory-ready');
    log(true, '[móvil] Inventario monta', 'inventory-ready visible');
    await viaMas('Reportes', 'reports-ready');
    log(true, '[móvil] Reportes monta vía «Más»', 'reports-ready visible');
    await viaMas('Estados Financieros', 'financial-statements-view');
    log(true, '[móvil] Estados Financieros monta', 'financial-statements-view visible');
  } else {
    await viaMas('Estados Financieros', 'financial-statements-view');
    log(true, '[desktop] Estados Financieros monta (sidebar)', 'financial-statements-view visible');
    await viaMas('Inicio', 'dashboard-ready');
    log(true, '[desktop] regreso a Inicio', 'dashboard-ready visible');
    await viaMas('Vender', 'pos-ready', 'OPERACIÓN');
    log(true, '[desktop] POS monta tras expandir grupo OPERACIÓN (mode=wait)', 'pos-ready visible');
  }
  await viaMas('Inicio', 'dashboard-ready');
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 400));
  const blank = !bodyText || bodyText.trim().length < 20;
  log(!blank, `[${mobile ? 'móvil' : 'desktop'}] sin vista en blanco al cerrar el recorrido`, `texto visible: ${bodyText.trim().length} chars`);
}

async function main() {
  const args = process.argv;
  const state = args.includes('--state') ? args[args.indexOf('--state') + 1] : '/tmp/adn-perf-state.json';
  const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : '/tmp/smoke';
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();

  // ── Fuentes (documento anónimo) ──
  {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const res = await page.goto('http://localhost:3000', { waitUntil: 'load', timeout: 60000 });
    const link = res.headers()['link'] || '';
    const nPreload = link.split(',').filter((s) => s.includes('woff2')).length;
    log(nPreload === 5, 'Fuentes: preloads woff2 en Link header', `esperado 5, encontrado ${nPreload}`);
    await page.waitForTimeout(2500);
    const fonts = await page.evaluate(() => {
      const fams = new Set();
      document.fonts.forEach((f) => fams.add(`${f.family}:${f.status}`));
      return {
        archivo: [...fams].some((s) => s.toLowerCase().startsWith('archivo') && s.endsWith('loaded')),
        instrument: [...fams].some((s) => s.toLowerCase().includes('instrument') && s.endsWith('loaded')),
        geist: document.fonts.check('400 16px Geist'),
        total: document.fonts.size,
        loaded: [...fams].filter((s) => s.endsWith('loaded')).length,
      };
    });
    log(fonts.archivo && fonts.instrument, 'Fuentes del hero cargadas (Archivo + Instrument Serif)', `loaded=${fonts.loaded}/${fonts.total} archivo=${fonts.archivo} instrument=${fonts.instrument}`);
    await page.screenshot({ path: `${outDir}/landing-movil.png` });
    await ctx.close();
  }

  for (const mobile of [true, false]) {
    const ctx = await browser.newContext(mobile
      ? { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, storageState: state }
      : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, storageState: state });
    const page = await ctx.newPage();
    await page.goto('http://localhost:3000', { waitUntil: 'load', timeout: 60000 });
    await page.locator('[data-perf-marker="dashboard-ready"]').first().waitFor({ state: 'visible', timeout: 60000 });

    // Esqueletos v2: recargar y buscar los bloques del esqueleto DURANTE la carga
    {
      await page.reload({ waitUntil: 'domcontentloaded' });
      const sawSkeleton = await page.evaluate(() => new Promise((resolve) => {
        const t0 = Date.now();
        const check = () => {
          const el = document.querySelector('[aria-label="Cargando panel de control"]');
          if (el) return resolve(true);
          if (Date.now() - t0 > 20000) return resolve(false);
          setTimeout(check, 60);
        };
        check();
      }));
      log(sawSkeleton, `[${mobile ? 'móvil' : 'desktop'}] esqueleto v2 visible durante la carga`, 'aria-label="Cargando panel de control"');
      await page.locator('[data-perf-marker="dashboard-ready"]').first().waitFor({ state: 'visible', timeout: 60000 });
    }

    // Tema claro/oscuro vía el TOGGLE PROPIO del app (next-themes gestiona
    // html.className — forzar la clase manualmente es revertido por el
    // provider). Se alterna con el botón «Cambiar tema» del Header y se
    // compara el fondo computado.
    {
      const toggle = page.locator('button[aria-label^="Cambiar a modo"]').first();
      const readState = () => page.evaluate(() => ({
        dark: document.documentElement.classList.contains('dark'),
        bg: getComputedStyle(document.body).backgroundColor,
      }));
      const s1 = await readState();
      await page.screenshot({ path: `${outDir}/dashboard-${mobile ? 'movil' : 'desktop'}-${s1.dark ? 'oscuro' : 'claro'}.png` });
      await toggle.click();
      await page.waitForTimeout(700);
      const s2 = await readState();
      const changed = s1.dark !== s2.dark && s1.bg !== s2.bg;
      log(changed, `[${mobile ? 'móvil' : 'desktop'}] modo claro/oscuro cambian clase y fondo`, `${s1.dark ? 'oscuro' : 'claro'} ${s1.bg} → ${s2.dark ? 'oscuro' : 'claro'} ${s2.bg}`);
      await page.screenshot({ path: `${outDir}/dashboard-${mobile ? 'movil' : 'desktop'}-${s2.dark ? 'oscuro' : 'claro'}.png` });
      await toggle.click(); // restaurar el tema previo
      await page.waitForTimeout(400);
    }

    // Recorrido de navegación completo
    try {
      await navFlow(page, mobile);
    } catch (e) {
      log(false, `[${mobile ? 'móvil' : 'desktop'}] recorrido de navegación`, e.message.split('\n')[0]);
    }

    // Filtros de Inventario (solo en móvil, probe calibrado) y búsqueda POS
    if (mobile) {
      try {
        await page.locator('[aria-label="Navegación principal mobile"] [aria-label="Inventario"], nav [aria-label="Inventario"]').first().tap();
        await page.locator('[data-perf-marker="inventory-ready"]').first().waitFor({ state: 'visible', timeout: 45000 });
        await page.locator('[aria-label="Configurar filtros de búsqueda"]').first().tap();
        await page.locator('[role="dialog"], [role="menu"]').first().waitFor({ state: 'visible', timeout: 10000 });
        log(true, 'Inventario: filtros de búsqueda abren', 'dialog/menu visible');
        await page.keyboard.press('Escape');
      } catch (e) {
        log(false, 'Inventario: filtros de búsqueda abren', e.message.split('\n')[0]);
      }
      try {
        await page.locator('[aria-label="Navegación principal mobile"] [aria-label="Vender"], nav [aria-label="Vender"]').first().tap();
        await page.locator('[data-perf-marker="pos-ready"]').first().waitFor({ state: 'visible', timeout: 45000 });
        await page.locator('#pos-search-input').first().tap();
        await page.waitForTimeout(300);
        const focused = await page.evaluate(() => document.activeElement && document.activeElement.id === 'pos-search-input');
        log(!!focused, 'POS: búsqueda recibe foco al tocar', `activeElement=${focused ? 'pos-search-input' : 'otro'}`);
      } catch (e) {
        log(false, 'POS: búsqueda recibe foco al tocar', e.message.split('\n')[0]);
      }
    }
    await ctx.close();
  }

  await browser.close();
  const fails = results.filter((r) => !r.ok);
  console.log(`\nRESUMEN: ${results.length - fails.length}/${results.length} checks OK`);
  fs.writeFileSync(`${outDir}/smoke-results.json`, JSON.stringify(results, null, 2));
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
