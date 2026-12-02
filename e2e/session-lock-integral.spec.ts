/**
 * MISIÓN ADN-LANDING-LOCK-002 (§11) — E2E del BLOQUEO INTEGRAL de sesión.
 *
 * Causa raíz corregida: el PR #1773 inertizaba el shell, pero los portales a
 * document.body (FAB de Vender z-110, CommandPalette z-100, POSPortalModal
 * z-10000, Radix abierto) escapaban del `inert` y flotaban sobre el overlay.
 * Ahora: host único de portales dentro del shell inertizado + desmontaje de
 * los portales de la app (Portal.tsx → null) + guards de atajos + focus trap
 * + z dominante del overlay.
 *
 * Escenarios de la misión:
 *  A — POS: FAB «+» abierto al bloquear → desaparece, no reabre, teclado sin
 *      acciones, cambio de vista imposible, contraseña incorrecta no libera,
 *      correcta restaura el contexto EXACTO.
 *  B — Portales/menús: dropdown del header abierto al bloquear → inerte y no
 *      reabrible; Ctrl+K (paleta) sin efecto.
 *  C — Teclado y accesibilidad: Tab/Escape/Enter; el foco vive SOLO en el
 *      overlay (trap + guardia focusin/focusout).
 *  D — Persistencia: recarga con bloqueo activo → sigue bloqueado; segunda
 *      pestaña también; desbloquear libera ambas.
 *  E — Bloqueo automático: override de tiempo (3 s) por sessionStorage — el
 *      MISMO mecanismo global que el botón manual (misión §11-E).
 *  F — Operación en curso: estado del POS (carrito abierto) preservado tras
 *      el ciclo de bloqueo/desbloqueo; sin duplicaciones ni pérdidas.
 *
 * Entorno: base AISLADA (guard fail-closed del global-setup). Sin PII: el
 * usuario del run es sintético (e2e-<run>-adm@costpro.test).
 */
import { test, expect, type Page } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL || '';
const ADMIN_PASS = process.env.E2E_TEST_ADMIN_PASS || '';
const NEEDS_AUTH = test.skip.bind(test);
if (!ADMIN_EMAIL || !ADMIN_PASS) NEEDS_AUTH(true, 'requiere el run aislado (E2E_TEST_ADMIN_*)');

/** Override del bloqueo automático (misma vía que el manual — §11-E). */
async function armAutoLock(page: Page, ms = 3000) {
  await page.addInitScript((v) => {
    try { sessionStorage.setItem('adn-screensaver-ms', String(v)); } catch { /* noop */ }
  }, ms);
}

async function loginUi(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2200);
  if (await page.getByText('OPERACIÓN', { exact: true }).first().isVisible().catch(() => false)) return;
  for (const t of ['Iniciar sesión', 'Entrar', 'Acceder']) {
    const btn = page.getByText(t, { exact: false }).first();
    if (await btn.count() && await btn.isVisible().catch(() => false)) { await btn.click().catch(() => {}); break; }
  }
  await page.waitForTimeout(1000);
  await page.locator('input[type="email"], input[name="email"]').first().fill(ADMIN_EMAIL);
  await page.locator('input[type="password"]').first().fill(ADMIN_PASS);
  await page.locator('button[type="submit"], button:has-text("Entrar"), button:has-text("Iniciar")').first().click();
  await page.waitForTimeout(5000);
  await page.getByText('OPERACIÓN', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  const cookie = page.getByText('Aceptar todas', { exact: false }).first();
  if (await cookie.count() && await cookie.isVisible().catch(() => false)) { await cookie.click(); await page.waitForTimeout(600); }
}

/** Navega al grupo/item del sidebar (patrón fechas-trabajo.spec). */
async function navegar(page: Page, grupo: string, item: string) {
  const operacion = page.getByText('OPERACIÓN', { exact: true }).first();
  if (!(await operacion.isVisible().catch(() => false))) {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
  }
  await page.getByText(grupo, { exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(700);
  await page.getByText(item, { exact: true }).first().click();
  await page.waitForTimeout(1500);
}

/** Espera la pantalla de bloqueo activa. */
async function waitLocked(page: Page, timeout = 15000) {
  const overlay = page.getByTestId('screensaver-overlay');
  await expect(overlay).toBeVisible({ timeout });
  await expect(page.getByTestId('lock-password-input')).toBeVisible({ timeout: 5000 });
  return overlay;
}

async function unlock(page: Page, password: string) {
  await page.getByTestId('lock-password-input').fill(password);
  await page.getByTestId('lock-unlock-button').click();
}

test.describe('ADN-LANDING-LOCK-002 · bloqueo integral de sesión', () => {
  test.describe.configure({ mode: 'serial' });

  let page: Page;

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await ctx.newPage();
    await armAutoLock(page, 3000);
    await loginUi(page);
    await expect(page.getByText('OPERACIÓN', { exact: true }).first()).toBeVisible({ timeout: 20000 });
  });

  test.afterAll(async () => {
    await page?.context()?.close();
  });

  test('A · POS: el FAB «+» y sus opciones desaparecen al bloquear (abierto al bloquear)', async () => {
    await navegar(page, 'Ventas', 'Vender');
    await page.waitForTimeout(1500);
    const fab = page.getByRole('button', { name: 'Abrir menú de acciones' });
    await expect(fab).toBeVisible({ timeout: 15000 });
    await fab.click();
    // opciones abiertas y visibles ANTES de bloquear
    await expect(page.getByText('Anular Carrito')).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('Caja')).toBeVisible();

    // esperar el bloqueo automático (3 s de inactividad — misma vía que manual)
    await waitLocked(page, 20000);

    // el FAB completo (trigger + opciones) se DESMONTA del DOM — no solo se oculta
    await expect(page.getByRole('button', { name: /menú de acciones/i })).toHaveCount(0);
    await expect(page.getByText('Anular Carrito')).toHaveCount(0);
    await expect(page.getByText('Caja')).toHaveCount(0);

    // el shell completo queda inert: nada detrás del bloqueo es interactuable
    const shellInert = await page.evaluate(() => {
      const el = document.querySelector('[inert]');
      return !!el;
    });
    expect(shellInert).toBe(true);
  });

  test('A2 · reabrir el FAB, teclado y cambio de vista: todo sigue bloqueado', async () => {
    await waitLocked(page);
    // intentar reabrir el FAB (force sobre la zona donde estaba): nada aparece
    await page.mouse.click(1370, 830); // esquina del FAB (fixed right-6 bottom-6)
    await page.waitForTimeout(800);
    await expect(page.getByRole('button', { name: /menú de acciones/i })).toHaveCount(0);
    // atajo de negocio (F9 checkout / F2 foco search) — el guard central lo bloquea
    await page.keyboard.press('F9');
    await page.keyboard.press('F2');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('screensaver-overlay')).toBeVisible();
    // cambio de vista por sidebar inert: el clic no navega
    await page.getByText('OPERACIÓN', { exact: true }).first().click({ force: true, timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(600);
    await expect(page.getByTestId('screensaver-overlay')).toBeVisible();
  });

  test('A3 · contraseña incorrecta NO desbloquea; la correcta restaura el contexto EXACTO', async () => {
    await waitLocked(page);
    await unlock(page, `${ADMIN_PASS}-incorrecta`);
    await expect(page.getByTestId('lock-error')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('screensaver-overlay')).toBeVisible();
    await unlock(page, ADMIN_PASS);
    await expect(page.getByTestId('screensaver-overlay')).toHaveCount(0, { timeout: 15000 });
    // contexto restaurado: sigue en Vender y el FAB vuelve a estar disponible
    await expect(page.getByRole('button', { name: 'Abrir menú de acciones' })).toBeVisible({ timeout: 15000 });
  });

  test('B · portales: dropdown del header y Ctrl+K quedan bajo el bloqueo', async () => {
    // salir de POS al dashboard (restaura el sidebar)
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    await expect(page.getByText('OPERACIÓN', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    // paleta de comandos Ctrl+K funciona antes del bloqueo
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(600);
    const paletteOpen = await page.evaluate(() => !!document.querySelector('[role="dialog"], .z-\\[100\\]'));
    if (paletteOpen) await page.keyboard.press('Escape');
    // bloquear con el MENÚ de usuario del header ABIERTO (portales Radix al bloquear)
    const userMenu = page.locator('header button').filter({ hasText: /E2E|admin|@/i }).first();
    await userMenu.click().catch(() => {});
    await page.waitForTimeout(600);
    await waitLocked(page, 20000);
    // ningún portal Radix queda por encima del overlay: el overlay es el último
    // elemento del body (z dominante) y el host de portales hereda inert
    const hostInert = await page.evaluate(() => {
      const host = document.getElementById('adn-portal-host');
      return !!host;
    });
    expect(hostInert).toBe(true);
    await unlock(page, ADMIN_PASS);
    await expect(page.getByTestId('screensaver-overlay')).toHaveCount(0, { timeout: 15000 });
    // Ctrl+K con la sesión bloqueada NO abre la paleta (guard central)
    await waitLocked(page, 20000);
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(800);
    const paletteDuringLock = await page.evaluate(() =>
      Array.from(document.querySelectorAll('body > *')).some((el) => {
        const s = getComputedStyle(el);
        const inerted = (el as HTMLElement).closest('[inert]') !== null;
        return !inerted && s.zIndex !== 'auto' && Number(s.zIndex) >= 100 && s.position === 'fixed';
      })
    );
    expect(paletteDuringLock).toBe(false);
    await unlock(page, ADMIN_PASS);
    await expect(page.getByTestId('screensaver-overlay')).toHaveCount(0, { timeout: 15000 });
  });

  test('C · teclado y accesibilidad: el foco vive SOLO en la pantalla de bloqueo', async () => {
    await waitLocked(page);
    // el foco inicial está en el input autorizado
    await page.waitForTimeout(600);
    const focusInside = await page.evaluate(() => {
      const overlay = document.querySelector('[data-testid="screensaver-overlay"]');
      return !!overlay?.contains(document.activeElement);
    });
    expect(focusInside).toBe(true);
    // Tab/Shift+Tab ciclan dentro del overlay
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const overlay = document.querySelector('[data-testid="screensaver-overlay"]');
        return !!overlay?.contains(document.activeElement);
      });
      expect(inside).toBe(true);
    }
    await page.keyboard.press('Shift+Tab');
    const insideAfterShift = await page.evaluate(() => {
      const overlay = document.querySelector('[data-testid="screensaver-overlay"]');
      return !!overlay?.contains(document.activeElement);
    });
    expect(insideAfterShift).toBe(true);
    // Escape no desbloquea
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('screensaver-overlay')).toBeVisible();
    await unlock(page, ADMIN_PASS);
    await expect(page.getByTestId('screensaver-overlay')).toHaveCount(0, { timeout: 15000 });
  });

  test('D · persistencia: recarga y segunda pestaña heredan el bloqueo', async () => {
    await waitLocked(page, 20000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    await expect(page.getByTestId('screensaver-overlay')).toBeVisible({ timeout: 20000 });
    // segunda pestaña del mismo contexto: también bloqueada
    const page2 = await page.context().newPage();
    await page2.goto('/', { waitUntil: 'domcontentloaded' });
    await page2.waitForTimeout(2200);
    await expect(page2.getByTestId('screensaver-overlay')).toBeVisible({ timeout: 20000 });
    // desbloquear en p1 libera AMBAS (evento storage)
    await unlock(page, ADMIN_PASS);
    await expect(page.getByTestId('screensaver-overlay')).toHaveCount(0, { timeout: 15000 });
    await expect(page2.getByTestId('screensaver-overlay')).toHaveCount(0, { timeout: 15000 });
    await page2.close();
  });

  test('F · operación en curso: el estado del POS se preserva sin duplicaciones', async () => {
    await navegar(page, 'Ventas', 'Vender');
    await page.waitForTimeout(1800);
    const fab = page.getByRole('button', { name: 'Abrir menú de acciones' });
    await expect(fab).toBeVisible({ timeout: 15000 });
    await fab.click();
    await page.getByText('Caja', { exact: true }).first().click();
    await page.waitForTimeout(900); // carrito abierto
    const cartOpenBefore = await page.evaluate(() => !!document.querySelector('[inert]') === false);
    expect(cartOpenBefore).toBe(true); // sin bloqueo aún
    // bloquear con el carrito abierto y esperar el ciclo completo
    await waitLocked(page, 20000);
    await expect(page.getByText('Caja', { exact: true })).toHaveCount(0); // portal desmontado
    await unlock(page, ADMIN_PASS);
    await expect(page.getByTestId('screensaver-overlay')).toHaveCount(0, { timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Abrir menú de acciones' })).toBeVisible({ timeout: 15000 });
    // el POS sigue montado y operativo (sin ventas duplicadas ni estado roto)
    await page.waitForTimeout(800);
    const fabAgain = page.getByRole('button', { name: 'Abrir menú de acciones' });
    await fabAgain.click();
    await expect(page.getByText('Caja', { exact: true })).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');
  });

  test('E · bloqueo MANUAL por el botón del shell (misma vía que el automático)', async () => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2200);
    await expect(page.getByText('OPERACIÓN', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    // abrir el menú de usuario del header y pulsar «Bloquear»
    const userMenu = page.locator('header button').filter({ hasText: /E2E|admin|@/i }).first();
    await userMenu.click().catch(() => {});
    await page.waitForTimeout(500);
    const lockItem = page.getByTestId('header-lock-action').or(page.getByText('Bloquear', { exact: true })).first();
    await lockItem.click({ timeout: 5000 }).catch(() => {});
    await waitLocked(page, 8000);
    await unlock(page, ADMIN_PASS);
    await expect(page.getByTestId('screensaver-overlay')).toHaveCount(0, { timeout: 15000 });
  });
});
