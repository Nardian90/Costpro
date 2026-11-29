const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, storageState: '/tmp/adn-perf-state.json' });
  const p = await ctx.newPage();
  await p.goto('http://localhost:3000', { waitUntil: 'load' });
  await p.locator('[data-perf-marker="dashboard-ready"]').first().waitFor({ timeout: 60000 });
  const info = await p.evaluate(() => {
    const nav = document.querySelector('[aria-label="Navegación del menú principal"]');
    if (!nav) return 'NO NAV CONTAINER';
    const findText = (t) => {
      const els = [...nav.querySelectorAll('button, a, [role="button"], [role="menuitem"], span, div')].filter(e => e.childElementCount === 0 && e.textContent.trim() === t);
      return els.length;
    };
    return ['Vender', 'Inventario', 'Inicio', 'Reportes', 'FINANZAS', 'Estados Financieros', 'OPERACIÓN'].map(t => `${t}:${findText(t)}`);
  });
  console.log(JSON.stringify(info));
  await b.close();
})();
