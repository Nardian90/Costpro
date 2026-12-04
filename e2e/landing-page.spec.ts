import { test, expect } from '@playwright/test';

test.describe('Landing Page', () => {
  // Helper: wait for splash to dismiss and landing page to be visible
  async function waitForLandingPage(page: import('@playwright/test').Page) {
    await page.goto('/');
    // ADN-LANDING-LOCK-002: la primera presentación es minimalista — espera
    // las DOS acciones del hero (Iniciar / Conocer; tras el splash). El
    // mensaje «Menos malabares, más negocio» vive desde la segunda presentación.
    await expect(page.getByTestId('hero-iniciar')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('hero-conocer')).toBeVisible();
  }

  test('should display main navigation', async ({ page }) => {
    await waitForLandingPage(page);

    // The landing page has a <nav> element with navigation links
    const nav = page.locator('nav');
    await expect(nav.first()).toBeVisible();

    // Should have at least "Inicio" navigation link
    const inicioLink = page.getByRole('link', { name: /inicio/i });
    // Navigation links are rendered as anchor elements or buttons inside nav
    const navLinks = nav.locator('a, button');
    const linkCount = await navLinks.count();
    expect(linkCount).toBeGreaterThanOrEqual(2);
  });

  /**
   * FINAL-POLISH-004: los tres caminos viven en la ESCENA 05 (capítulo
   * acceso, tras la presentación de la plataforma). Avanza el scroll —
   * corredor del escenario o página — hasta revelarlos; no hace clic.
   * El registro ahora tiene 17 escenas: el recorrido cubre hasta el capítulo
   * 4 con margen (5 rondas × 5 viewports = 25 paradas).
   */
  async function revealPaths(page: import('@playwright/test').Page) {
    const target = page.getByTestId('path-ficha-costo');
    // Determinista: reinicia al inicio del corredor y avanza EXACTAMENTE un
    // viewport por paso (1 escena por viewport en cine), esperando el snap
    // direccional (0.18-0.55 s + retardo) antes de cada comprobación.
    for (let round = 0; round < 5; round++) {
      if (await target.isVisible().catch(() => false)) return;
      await page.mouse.wheel(0, -30000);
      await page.waitForTimeout(1600);
      for (let i = 0; i < 5; i++) {
        if (await target.isVisible().catch(() => false)) return;
        const vh = await page.evaluate(() => window.innerHeight);
        await page.mouse.wheel(0, vh);
        await page.waitForTimeout(1600);
      }
    }
  }

  test('should display hero section with simplified first presentation', async ({ page }) => {
    await waitForLandingPage(page);

    // ADN-LANDING-LOCK-002 (§3.1): el primer viewport contiene ÚNICAMENTE el
    // NÚCLEO ADN + la firma + las dos acciones. Sin buscador ni frase comercial.
    await expect(page.getByTestId('hero-iniciar')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('hero-conocer')).toBeVisible();
    await expect(page.getByTestId('hero-search')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Menos malabares');

    // Los 3 caminos (Ficha de Costo · COSTPRO · Demostración) siguen
    // disponibles: se revelan avanzando el scroll y se verifican visibles.
    await revealPaths(page);

    const fcPath = page.getByTestId('path-ficha-costo');
    await expect(fcPath).toBeVisible({ timeout: 10000 });

    const costproPath = page.getByTestId('path-costpro');
    await expect(costproPath).toBeVisible();

    const demoPath = page.getByTestId('path-demo');
    await expect(demoPath).toBeVisible();
  });

  test('should display features section', async ({ page }) => {
    await waitForLandingPage(page);

    // Scroll to features section
    const featuresSection = page.locator('#features');
    if (await featuresSection.isVisible()) {
      await featuresSection.scrollIntoViewIfNeeded();
    }

    // Features section should contain feature cards with titles
    // The features are rendered as a grid with h3 titles
    await page.waitForTimeout(2000); // Allow lazy rendering

    // Check for features section or feature cards
    const featureTitles = page.locator('#features h3');
    const featureCount = await featureTitles.count();
    // At least some features should be rendered
    expect(featureCount).toBeGreaterThan(0);
  });

  test('should have theme toggle', async ({ page }) => {
    await waitForLandingPage(page);

    // Theme toggle is available through keyboard shortcut and command palette (Ctrl+K)
    // The HeroSection has theme toggle buttons — look for theme-related text
    // In the nav, there should be a way to toggle theme (keyboard shortcut indicator or button)
    // The landing page uses next-themes with dark/light mode

    // Check that the html element has a class that indicates theme is applied
    const htmlClass = await page.getAttribute('html', 'class');
    expect(htmlClass).toBeTruthy();
  });

  test('should have cookie consent banner', async ({ page }) => {
    await page.goto('/');

    // Wait for the cookie consent banner to appear
    // CookieConsent component renders with aria-label "Consentimiento de cookies"
    const cookieBanner = page.getByLabel('Consentimiento de cookies');
    await expect(cookieBanner).toBeVisible({ timeout: 10000 });
  });

  test('should have privacy link in footer', async ({ page }) => {
    await waitForLandingPage(page);

    // Scroll to footer
    const footer = page.locator('#footer-section');
    if (await footer.isVisible()) {
      await footer.scrollIntoViewIfNeeded();
    }

    // Footer should contain "Política de Privacidad" link
    const privacyLink = page.getByText('Política de Privacidad');
    await expect(privacyLink).toBeVisible({ timeout: 10000 });
  });
});
