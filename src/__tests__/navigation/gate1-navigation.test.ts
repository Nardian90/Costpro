/**
 * GATE 1 — Tests de integridad de navegación (Fase 5).
 *
 * Valida la fuente única (navigation-definition.ts) y todas sus derivaciones:
 *   1. Sin destinos muertos (cada hoja → ViewType existente).
 *   2. Home única: dashboard; occ normaliza a dashboard.
 *   3. Guard de roles coherente con la definición (y sin cambios de permisos).
 *   4. Sidebar / Palette / Móvil derivan de la MISMA definición (sin listas paralelas).
 *   5. Breadcrumb: Inicio → dashboard, hubs navegables.
 *   6. Derivaciones consistentes entre superficies.
 *
 * Estos tests hacen imposible reintroducir los 13 destinos muertos del GATE 0
 * o una segunda home sin que la suite falle.
 */

import { describe, it, expect } from 'vitest';
import {
  NAVIGATION_SECTIONS,
  ACTION_EXTENSIONS,
  COST_SHEETS_TABS,
  HOME_VIEW,
  HOME_ITEM,
  LEGACY_VIEW_ALIASES,
  MOBILE_MAIN_TABS,
  TECHNICAL_VIEW_IDS,
  VALID_VIEWS,
  flattenNavigation,
  normalizeLegacyView,
} from '@/config/navigation/navigation-definition';
import {
  SIDEBAR_STRUCTURE,
  isViewAllowedForRole,
  filterModulesByRole,
} from '@/config/navigation/sidebar.structure';
import NAVIGATION_MAP, {
  getNavigationRoute,
  isSidebarItemActive,
  getBreadcrumbForView,
} from '@/config/navigation/navigation-map';
import { SYSTEM_ACTIONS, getActionsForUser } from '@/config/actions';

// ─── 1. Integridad: cero destinos muertos ─────────────────────────────

describe('Fuente única — integridad', () => {
  const leaves = flattenNavigation();

  it('cada hoja de la definición apunta a un ViewType válido', () => {
    const dead = leaves.filter(l => !VALID_VIEWS.has(l.route?.view ?? l.id));
    expect(dead.map(l => l.id)).toEqual([]);
  });

  it('ACTION_EXTENSIONS apunta a ViewTypes válidos', () => {
    const dead = ACTION_EXTENSIONS.filter(e => !VALID_VIEWS.has(e.route.view));
    expect(dead.map(e => e.id)).toEqual([]);
  });

  it('no hay IDs duplicados entre hojas ni entre hojas y extensiones', () => {
    const ids = [...leaves.map(l => l.id), ...ACTION_EXTENSIONS.map(e => e.id)];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('la estructura del sidebar refleja exactamente las secciones de la definición', () => {
    expect(SIDEBAR_STRUCTURE.map(g => g.id)).toEqual(NAVIGATION_SECTIONS.map(s => s.id));
    expect(SIDEBAR_STRUCTURE.map(g => g.label)).toEqual(NAVIGATION_SECTIONS.map(s => s.label));
  });

  it('las secciones son exactamente las aprobadas en el baseline', () => {
    // MISIÓN 2026-11-13: «RECURSOS HUMANOS» añadida entre OPERACIÓN y ANÁLISIS
    // (Trabajadores y Comisiones trasladado — misma vista, mismos roles).
    // MISIÓN CP-NAV-FINANCIAL-STATEMENTS-TOP-LEVEL-NAVIGATION-001 (2026-11-22):
    // «Estados Financieros» es sección PROPIA de primer nivel — PRIMERA del
    // menú, al mismo nivel jerárquico que OPERACIÓN (ya no es hoja suya).
    expect(NAVIGATION_SECTIONS.map(s => s.id)).toEqual([
      'financial-statements', 'operacion', 'recursos-humanos', 'analisis', 'sistema', 'ayuda', 'desarrollo',
    ]);
  });
});

// ─── 2. Home única ────────────────────────────────────────────────────

describe('Home única (GATE 1 §1)', () => {
  it('HOME_VIEW es dashboard', () => {
    expect(HOME_VIEW).toBe('dashboard');
  });

  it('occ normaliza a dashboard (alias de migración obligatorio)', () => {
    expect(normalizeLegacyView('occ').view).toBe('dashboard');
    expect(LEGACY_VIEW_ALIASES['occ']).toEqual({ view: 'dashboard' });
  });

  it('ninguna hoja del menú apunta a occ', () => {
    const occRefs = flattenNavigation().filter(l => (l.route?.view ?? l.id) === 'occ');
    expect(occRefs).toEqual([]);
  });

  it('el ítem fijo Inicio apunta al dashboard', () => {
    expect(HOME_ITEM.id).toBe('dashboard');
  });

  it('los wrappers legacy no quedan como destinos de menú', () => {
    for (const wrapper of ['punto_venta', 'costos', 'tienda', 'analitica', 'administracion', 'recursos', 'otros', 'ipv_module']) {
      expect(LEGACY_VIEW_ALIASES[wrapper]).toBeDefined();
    }
  });
});

// ─── 3. Guard de roles (sin cambios de permisos) ──────────────────────

describe('Guard isViewAllowedForRole', () => {
  it('dashboard y occ siempre permitidos (home role-aware)', () => {
    expect(isViewAllowedForRole('dashboard', 'clerk')).toBe(true);
    expect(isViewAllowedForRole('occ', 'clerk')).toBe(true);
  });

  it('SISTEMA bloquea roles no admin', () => {
    for (const view of ['settings', 'users', 'roles', 'health', 'audit', 'rss_management', 'fiscal-close']) {
      expect(isViewAllowedForRole(view, 'clerk')).toBe(false);
      expect(isViewAllowedForRole(view, 'admin')).toBe(true);
    }
  });

  it('EN DESARROLLO: IPV sigue admin-only (CP-INFRA-002: pick3 y wallet retirados del producto activo)', () => {
    for (const view of ['ipv'] as const) {
      expect(isViewAllowedForRole(view, 'manager')).toBe(false);
      expect(isViewAllowedForRole(view, 'admin')).toBe(true);
    }
  });

  it('OPERACIÓN: clerk ve pos y sales-hub; warehouse no', () => {
    expect(isViewAllowedForRole('pos', 'clerk')).toBe(true);
    expect(isViewAllowedForRole('sales-hub', 'clerk')).toBe(true);
    expect(isViewAllowedForRole('pos', 'warehouse')).toBe(false);
    expect(isViewAllowedForRole('sales-hub', 'warehouse')).toBe(false);
  });

  it('Costo: encargado conserva acceso (condición §5 — sin cambio de permisos)', () => {
    for (const view of ['cost-sheets', 'estructura-costo', 'costeo-dinamico', 'production-orders']) {
      expect(isViewAllowedForRole(view, 'encargado')).toBe(true);
      expect(isViewAllowedForRole(view, 'costo')).toBe(true);
    }
  });

  it('warehouse accede a Almacén y Logística', () => {
    expect(isViewAllowedForRole('inventory', 'warehouse')).toBe(true);
    expect(isViewAllowedForRole('reception_list', 'warehouse')).toBe(true);
  });

  it('AYUDA es universal (solo Centro de Ayuda) — incl. rol costo', () => {
    for (const role of ['admin', 'manager', 'encargado', 'clerk', 'usuario', 'warehouse', 'costo']) {
      expect(isViewAllowedForRole('help', role)).toBe(true);
    }
  });

  it('COSTPRO 4: EN DESARROLLO completa (incl. las 4 antes universales) es admin-only — mandato del propietario', () => {
    // Antes (fix/navigation-orphaned-development) wiki/academy/legal/bank-rec
    // eran universales. El mandato COSTPRO 4 revoca ese acceso: TODA la
    // sección EN DESARROLLO queda reservada al rol admin (herencia de la
    // sección + refuerzo backend withRole en las APIs exclusivas).
    // CP-INFRA-002b (2026-10-23): academy retirado del producto activo — se
    // verifica explícitamente que YA NO es una vista permitida.
    const desarrolloViews = ['wiki', 'legal'];
    for (const view of desarrolloViews) {
      expect(isViewAllowedForRole(view, 'admin')).toBe(true);
      for (const role of ['manager', 'encargado', 'clerk', 'usuario', 'warehouse', 'costo']) {
        expect(isViewAllowedForRole(view, role)).toBe(false);
      }
    }
  });

  it('vistas contextuales fuera del menú siguen accesibles (default-open, igual que antes)', () => {
    for (const view of ['recepcion', 'sales_catalog', 'devolutions', 'quotations', 'cash_report']) {
      expect(isViewAllowedForRole(view, 'clerk')).toBe(true);
    }
  });
});

// ─── 4. Derivaciones consistentes (sin listas paralelas) ──────────────

describe('Derivaciones — Sidebar · Palette · Móvil · Rutas', () => {
  it('cada hoja de menú tiene una acción de palette derivada con el MISMO id', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    const paletteIds = SYSTEM_ACTIONS.map(a => a.id);
    for (const id of menuIds) {
      expect(paletteIds).toContain(id);
    }
    // La home (Inicio → dashboard) también es buscable en el palette
    expect(paletteIds).toContain('dashboard');
  });

  it('no existen acciones res-* (destinos muertos del palette histórico)', () => {
    const dead = SYSTEM_ACTIONS.filter(a => a.id.startsWith('res-'));
    expect(dead).toEqual([]);
  });

  it('las acciones de palette resuelven una ruta real', () => {
    for (const action of SYSTEM_ACTIONS) {
      expect(getNavigationRoute(action.route)).not.toBeNull();
    }
  });

  it('los 4 tabs móviles fijos son los aprobados y tienen mapa de estado activo', () => {
    expect(MOBILE_MAIN_TABS.map(t => t.id)).toEqual([
      'pos', 'reception_list', 'inventory', 'cash',
    ]);
    for (const tab of MOBILE_MAIN_TABS) {
      expect(tab.activeViews.length).toBeGreaterThan(0);
      expect(tab.activeViews).toContain(tab.id);
    }
  });

  it('P2-5 corregido: Trazabilidad (history) activa Inventario, NO Vender', () => {
    const vender = MOBILE_MAIN_TABS.find(t => t.id === 'pos')!;
    const inventario = MOBILE_MAIN_TABS.find(t => t.id === 'inventory')!;
    expect(vender.activeViews).not.toContain('history');
    expect(inventario.activeViews).toContain('history');
  });

  it('Gestión de Tiendas es alcanzable desde el menú (sheet Más móvil incluido)', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    expect(menuIds).toContain('management-hub');
  });

  it('el estado activo del sidebar funciona para rutas directas y módulos', () => {
    expect(isSidebarItemActive('dashboard', 'dashboard', '', '')).toBe(true);
    expect(isSidebarItemActive('pos', 'pos', '', '')).toBe(true);
    expect(isSidebarItemActive('cost-analytics', 'cost-sheets', '', 'cost-analytics')).toBe(true);
    expect(isSidebarItemActive('cost-sheets', 'cost-sheets', '', 'gen-easy')).toBe(true);
    expect(isSidebarItemActive('cost-sheets', 'cost-sheets', '', 'cost-analytics')).toBe(false);
  });

  it('rutas module-route resuelven tab correcto (Tablero Dinámico, Fichas)', () => {
    expect(getNavigationRoute('cost-analytics')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'cost-analytics' });
    // GATE 1.4R.1 (mandato §4): el clic en el menú abre el NÚCLEO DE TRABAJO
    // (Experto), no "Generar Fácil".
    expect(getNavigationRoute('cost-sheets')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'main' });
    expect(getNavigationRoute('pos')).toEqual({ type: 'direct', view: 'pos' });
  });

  it('hub Venta: tarjetas clave resuelven ruta (devolutions/quotations publicadas)', () => {
    expect(getNavigationRoute('devolutions')).toEqual({ type: 'direct', view: 'devolutions' });
    expect(getNavigationRoute('quotations')).toEqual({ type: 'direct', view: 'quotations' });
  });
});

// ─── 5. Breadcrumb ────────────────────────────────────────────────────

describe('Breadcrumb', () => {
  it('home única: dashboard muestra solo "Inicio"', () => {
    const items = getBreadcrumbForView('dashboard');
    expect(items).toEqual([{ label: 'Inicio', isCurrent: true }]);
  });

  it('occ (por si algo aún lo llama) muestra "Inicio"', () => {
    const items = getBreadcrumbForView('occ');
    expect(items).toEqual([{ label: 'Inicio', isCurrent: true }]);
  });

  it('pos cuelga del grupo Ventas con label de acción "Vender" (GATE 1.3 + CAMBIO 4)', () => {
    const items = getBreadcrumbForView('pos');
    expect(items.map(i => i.label)).toEqual(['OPERACIÓN', 'Ventas', 'Vender']);
  });

  it('sales cuelga del grupo Ventas → Opciones con label desambiguado', () => {
    const items = getBreadcrumbForView('sales');
    expect(items.map(i => i.label)).toEqual(['OPERACIÓN', 'Ventas', 'Opciones', 'Historial de Ventas']);
  });

  it('history (Trazabilidad) cuelga de Almacén, no de Venta', () => {
    const items = getBreadcrumbForView('history');
    expect(items.map(i => i.label)).toEqual(['OPERACIÓN', 'Almacén', 'Inventario', 'Trazabilidad (Movimientos de Stock)']);
  });

  it('cash muestra "Caja" (un solo concepto)', () => {
    const items = getBreadcrumbForView('cash');
    expect(items[items.length - 1].label).toBe('Caja');
  });

  it('sales-hub se llama "Opciones" dentro del grupo Ventas (CAMBIO 4: fin de la relación Ventas→Vender→Ventas)', () => {
    const items = getBreadcrumbForView('sales-hub');
    expect(items.map(i => i.label)).toEqual(['OPERACIÓN', 'Ventas', 'Opciones']);
  });
});

// ─── 5b. GATE 1.3 — dominio Venta: Vender (acción) + Ventas (hub) ────

describe('GATE 1.3 — Vender/Ventas', () => {
  it('la definición usa "Vender" para pos y "Opciones" para sales-hub dentro del grupo Ventas (CAMBIO 4)', () => {
    const labels = Object.fromEntries(flattenNavigation().map(l => [l.id, l.label]));
    expect(labels['pos']).toBe('Vender');
    expect(labels['sales-hub']).toBe('Opciones');
    // CAMBIO 4: "Ventas" es el GRUPO (submenu — no es hoja de flattenNavigation);
    // ninguna hoja del menú se llama exactamente "Ventas" (relación semántica clara)
    expect(Object.values(labels).filter(l => l === 'Ventas')).toEqual([]);
    // "Terminal de Venta" ya no es label visible (queda como keyword)
    expect(Object.values(labels)).not.toContain('Terminal de Venta');
    // Ningún label de menú es exactamente "Venta" (colisión eliminada)
    expect(Object.values(labels)).not.toContain('Venta');
  });

  it('el grupo Ventas existe como submenu con hijos Vender + Listado de precios + Reporte Entrega + IPV + Opciones (CAMBIO 4 + CAMBIO 2026-10 + MISIÓN IPV 2026-10-16 + MISIÓN CP-SALES-PRICE-LIST-001)', () => {
    const operacion = NAVIGATION_SECTIONS.find(s => s.id === 'operacion');
    const ventas = operacion?.children?.find(c => c.id === 'ventas');
    expect(ventas?.type).toBe('submenu');
    expect(ventas?.label).toBe('Ventas');
    // CAMBIO 2026-10: acceso directo a Reporte Entrega (cash_report) entre
    // Vender y Opciones — misma vista existente, sin segunda implementación.
    // MISIÓN 2026-10-16 (IPV): nueva hoja ipv_ventas entre Reporte Entrega y
    // Opciones — vista canónica única de Ingresos por Ventas (ver
    // src/__tests__/navigation/ipv-ventas-navigation.test.ts para su contrato).
    // MISIÓN 2026-11-09 (CP-SALES-PRICE-LIST-001): 'listado-precios' IMMEDIATAMENTE
    // después de Vender — consulta + PDF de precios (solo lectura).
    expect(ventas?.children?.map(c => c.id)).toEqual(['pos', 'listado-precios', 'cash_report', 'ipv_ventas', 'sales-hub']);
    expect(ventas?.children?.map(c => c.label)).toEqual(['Vender', 'Listado de precios', 'Reporte Entrega', 'IPV — Ingresos por Ventas', 'Opciones']);
  });

  it('el acceso directo Reporte Entrega conserva la política de permisos del acceso original en Caja (sin ampliar privilegios)', () => {
    // El acceso original vive dentro de la vista Caja, cuyo guard permite
    // admin/manager/encargado/clerk (CashClosureView). El acceso directo
    // declara EXACTAMENTE esos roles: 'usuario' y 'warehouse' no lo ven.
    for (const role of ['admin', 'manager', 'encargado', 'clerk']) {
      expect(isViewAllowedForRole('cash_report', role)).toBe(true);
    }
    for (const role of ['usuario', 'warehouse']) {
      expect(isViewAllowedForRole('cash_report', role)).toBe(false);
    }
    // El destino del acceso directo es la MISMA vista que abre Caja.
    expect(getNavigationRoute('cash_report')).toEqual({ type: 'direct', view: 'cash_report' });
  });

  it('"Terminal de Venta" sigue siendo descubrible como keyword de pos', () => {
    const pos = flattenNavigation().find(l => l.id === 'pos');
    expect(pos?.keywords).toContain('terminal de venta');
    expect(pos?.keywords).toContain('pos');
  });

  it('las vistas del hub Ventas y de FINANZAS son acciones de palette (⌘K directo)', () => {
    const ids = SYSTEM_ACTIONS.map(a => a.id);
    for (const id of ['sales', 'cash', 'inventory_count', 'devolutions', 'quotations']) {
      expect(ids).toContain(id);
    }
    // MISIÓN CP-NAV-FINANCE-REORGANIZATION-001 (2026-11-25): las cuentas se
    // graduaron a hojas de FINANZAS — siguen siendo acciones de palette
    // (derivadas del árbol) con su id canónico snake.
    for (const id of ['accounts_payable', 'accounts_receivable']) {
      expect(ids).toContain(id);
    }
  });

  it('buscar "caja" resuelve UNA acción Caja (no POS ni hub)', () => {
    const actions = getActionsForUser('clerk');
    const matching = actions.filter(a =>
      a.label.toLowerCase().includes('caja') || a.keywords.includes('caja')
    );
    expect(matching.map(a => a.id)).toEqual(['cash']);
  });

  it('las extensiones del hub Ventas NO aparecen en el sheet móvil (mobileHide)', () => {
    const ext = ACTION_EXTENSIONS.filter(e => e.mobileHide);
    // MISIÓN INGRESOS/EGRESOS 2026-10-20: 'cash' se GRADUÓ de extensión a hoja
    // de menú del submenú «Caja» (mismo ViewType, sin segunda implementación)
    // — ya no es extensión; conserva mobileHide como hoja (el móvil la alcanza
    // por su tab inferior dedicado, no por el sheet «Más»).
    expect(ext.map(e => e.id)).toEqual(expect.arrayContaining(['sales', 'devolutions']));
    expect(ext.map(e => e.id)).not.toContain('cash');
    // CP-NAV-FINANCE-REORGANIZATION-001: las cuentas tampoco son extensiones
    // (graduadas a hojas del submenú FINANZAS — mismas vistas, mismo guard).
    expect(ext.map(e => e.id)).not.toContain('accounts-payable');
    expect(ext.map(e => e.id)).not.toContain('accounts-receivable');
    // La hoja de menú «Caja» conserva mobileHide (móvil = tab inferior dedicado).
    const finanzasSubmenu = NAVIGATION_SECTIONS.find(s => s.id === 'operacion')
      ?.children?.find(c => c.id === 'finanzas');
    const cashLeaf = finanzasSubmenu?.children?.find(c => c.id === 'cash');
    expect(cashLeaf?.mobileHide).toBe(true);
    // Sin duplicación: la acción «Caja» del palette se deriva del árbol.
    expect(SYSTEM_ACTIONS.filter(a => a.id === 'cash')).toHaveLength(1);
  });

  it('los roles del dominio venta siguen intactos (clerk sí, warehouse no)', () => {
    expect(isViewAllowedForRole('pos', 'clerk')).toBe(true);
    expect(isViewAllowedForRole('sales-hub', 'clerk')).toBe(true);
    expect(isViewAllowedForRole('cash', 'clerk')).toBe(true);
    expect(isViewAllowedForRole('pos', 'warehouse')).toBe(false);
  });
});

// ─── 6. Roles de palette ──────────────────────────────────────────────

describe('Command Palette por rol', () => {
  it('clerk no ve acciones admin (users, roles, audit, ipv)', () => {
    const ids = getActionsForUser('clerk').map(a => a.id);
    for (const admin of ['users', 'roles', 'audit', 'health', 'rss_management', 'ipv']) {
      expect(ids).not.toContain(admin);
    }
  });

  it('admin ve todo el palette', () => {
    const ids = getActionsForUser('admin').map(a => a.id);
    expect(ids).toContain('users');
    expect(ids).toContain('ipv');
    expect(ids).toContain('pos');
  });

  it('las extensiones contextuales están en el palette (calculadora, nueva recepción) — chat retirado (CAMBIO 3)', () => {
    const ids = getActionsForUser('admin').map(a => a.id);
    expect(ids).toContain('calculator');
    expect(ids).toContain('recepcion');
    // CAMBIO 3: "Chat con Darian" ya NO es entrada de palette — Darian vive
    // dentro de Inicio (AI Command Center); la entrada duplicada se retiró.
    expect(ids).not.toContain('chat');
  });
});

// ───────────────────────────────────────────────────────────────────────
// GATE 1.4R — Remediación UX/IA · Fichas de Costo
// (Arena FC P0, modos/acciones/herramientas en palette, breadcrumb de
//  tabs técnicas, rename "Análisis de Fichas")
// ───────────────────────────────────────────────────────────────────────

describe('GATE 1.4R — Palette del dominio Costo', () => {
  it('Arena FC es una acción de palette con ruta module-route a SU tab', () => {
    const ids = getActionsForUser('admin').map(a => a.id);
    expect(ids).toContain('arena-fc');
    // No aterriza en el default del módulo (falsa pista prohibida §12)
    expect(getNavigationRoute('arena-fc')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'arena-fc' });
  });

  it('modos, herramientas y acciones del editor están en palette (UX-003/UX-008)', () => {
    const ids = getActionsForUser('admin').map(a => a.id);
    for (const id of ['view-assisted', 'view-reading', 'templates', 'massive-gen', 'steel-calculator', 'tool-save', 'tool-import', 'tool-export-excel', 'tool-export-pdf']) {
      expect(ids).toContain(id);
    }
  });

  it('las acciones tool-* resuelven su tab (el puente existente ejecuta la acción)', () => {
    expect(getNavigationRoute('tool-import')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'tool-import' });
    expect(getNavigationRoute('tool-save')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'tool-save' });
    expect(getNavigationRoute('tool-export-excel')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'tool-export-excel' });
    expect(getNavigationRoute('tool-export-pdf')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'tool-export-pdf' });
  });

  it('las nuevas herramientas resuelven ruta module-route (massive-gen, steel-calculator)', () => {
    expect(getNavigationRoute('massive-gen')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'massive-gen' });
    expect(getNavigationRoute('steel-calculator')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'steel-calculator' });
  });

  it('"generar" NO duplica entradas: solo el módulo cubre la generación principal (§8)', () => {
    const actions = getActionsForUser('admin');
    const genHits = actions.filter(a =>
      a.label.toLowerCase().includes('generar ficha') || a.keywords.includes('generar')
    );
    expect(genHits.map(a => a.id)).toEqual(['cost-sheets']);
  });

  it('las extensiones de Costo usan roles del dominio (clerk no las ve)', () => {
    const clerkIds = getActionsForUser('clerk').map(a => a.id);
    expect(clerkIds).not.toContain('arena-fc');
    expect(clerkIds).not.toContain('tool-import');
    const encargadoIds = getActionsForUser('encargado').map(a => a.id);
    expect(encargadoIds).toContain('arena-fc');
  });

  it('las nuevas extensiones NO aparecen en el sheet móvil (mobileHide — módulo ya es alcanzable)', () => {
    const ext = ACTION_EXTENSIONS.filter(e => e.mobileHide);
    expect(ext.map(e => e.id)).toEqual(expect.arrayContaining(['arena-fc', 'view-assisted', 'templates']));
  });

  it('el test "caja" del GATE 1.3 sigue resolviendo UNA sola acción (sin contaminar keywords)', () => {
    const actions = getActionsForUser('clerk');
    const matching = actions.filter(a =>
      a.label.toLowerCase().includes('caja') || a.keywords.includes('caja')
    );
    expect(matching.map(a => a.id)).toEqual(['cash']);
  });
});

describe('GATE 1.4R — Breadcrumb de tabs técnicas (UX-002 en la fuente)', () => {
  const MODULE_PATH = ['OPERACIÓN', 'Costo', 'Fichas de Costo']; // el componente antepone Home

  it('arena-fc: path del módulo + leaf "Arena FC" (sin "Módulo No Disponible")', () => {
    const items = getBreadcrumbForView('cost-sheets', '', 'arena-fc');
    expect(items.map(i => i.label)).toEqual([...MODULE_PATH, 'Arena FC']);
    expect(items.some(i => i.label === 'Módulo No Disponible')).toBe(false);
  });

  it('editor (main): leaf "Experto" (GATE 1.4R.1 — ex "Tablero Principal")', () => {
    const items = getBreadcrumbForView('cost-sheets', '', 'main');
    expect(items.map(i => i.label)).toEqual([...MODULE_PATH, 'Experto']);
  });

  it('plantillas, masiva y estructural: leaf con label del registro', () => {
    expect(getBreadcrumbForView('cost-sheets', '', 'templates').map(i => i.label)).toEqual([...MODULE_PATH, 'Plantillas de Fichas']);
    expect(getBreadcrumbForView('cost-sheets', '', 'massive-gen').map(i => i.label)).toEqual([...MODULE_PATH, 'Generación Masiva']);
    expect(getBreadcrumbForView('cost-sheets', '', 'steel-calculator').map(i => i.label)).toEqual([...MODULE_PATH, 'Calculadora Estructural']);
  });

  it('modos (view-assisted / view-reading): breadcrumb del modo, no vista falsa', () => {
    expect(getBreadcrumbForView('cost-sheets', '', 'view-assisted').map(i => i.label)).toEqual([...MODULE_PATH, 'Abrir Modo Asistido']);
    expect(getBreadcrumbForView('cost-sheets', '', 'view-reading').map(i => i.label)).toEqual([...MODULE_PATH, 'Informe de la Ficha']);
  });

  it('cost-analytics sigue resolviendo como hoja de menú de ANÁLISIS (CAMBIO 8: "Análisis de datos")', () => {
    const items = getBreadcrumbForView('cost-sheets', '', 'cost-analytics');
    expect(items.map(i => i.label)).toEqual(['ANÁLISIS', 'Análisis de datos']);
  });

  it('secciones internas sin registro conservan leaf "Fichas de Costo" (comportamiento previo)', () => {
    const items = getBreadcrumbForView('cost-sheets', '', 'all-annexes');
    expect(items.map(i => i.label)).toEqual([...MODULE_PATH]);
  });

  it('ninguna tab conocida produce "Módulo No Disponible"', () => {
    for (const tab of ['gen-easy', 'main', 'templates', 'arena-fc', 'view-assisted', 'view-reading', 'tool-save', 'tool-import', 'tool-export-excel', 'tool-export-pdf', 'massive-gen', 'steel-calculator']) {
      const items = getBreadcrumbForView('cost-sheets', '', tab);
      expect(items.some(i => i.label === 'Módulo No Disponible')).toBe(false);
    }
  });
});

describe('GATE 1.4R — Semántica del nombre (§7)', () => {
  it('el label de cost-analytics es "Análisis de datos" (CAMBIO 8; no Tablero Dinámico)', () => {
    const leaf = flattenNavigation().find(l => l.id === 'cost-analytics');
    expect(leaf?.label).toBe('Análisis de datos');
  });

  it('"Tablero Dinámico" ya no existe como label en ninguna hoja', () => {
    const legacy = flattenNavigation().filter(l => l.label === 'Tablero Dinámico');
    expect(legacy).toEqual([]);
  });

  it('"ficha" descubre el análisis desde su dominio (keyword)', () => {
    const leaf = flattenNavigation().find(l => l.id === 'cost-analytics');
    expect(leaf?.keywords).toContain('fichas');
    expect(leaf?.keywords).toContain('análisis de fichas');
  });
});

describe('GATE 1.4R — Contrato anti-duplicación', () => {
  it('Arena FC NO es hoja de menú (único camino: módulo + palette — sin duplicar navegación)', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    expect(menuIds).not.toContain('arena-fc');
  });

  it('los modos y tool-* NO son hojas de menú (siguen siendo modo/acción, §9/§10)', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    for (const id of ['view-assisted', 'view-reading', 'tool-save', 'tool-import', 'tool-export-excel', 'tool-export-pdf']) {
      expect(menuIds).not.toContain(id);
    }
  });

  it('los modos usan render por viewMode (no existe vista Asistido/Informe como destino de menú)', () => {
    // Guard de roles: si alguien los convirtiera en menú, esto fallaría al
    // existir como hojas. Aquí: siguen siendo tabs técnicas del módulo.
    expect(isViewAllowedForRole('view-assisted', 'encargado')).toBe(true); // default-open técnico
    expect(flattenNavigation().find(l => l.id === 'view-assisted')).toBeUndefined();
  });
});

// ───────────────────────────────────────────────────────────────────────
// GATE 1.4R.1 — Reconstrucción integral · Experto / Generación Masiva /
// palette VIEW+ACTION / segunda navegación
// ───────────────────────────────────────────────────────────────────────

describe('GATE 1.4R.1 — Experto (recuperación del Tablero Principal)', () => {
  it('el tab main existe en el registro con label "Experto" y es palette-descubrible', () => {
    const main = COST_SHEETS_TABS.find(t => t.id === 'main');
    expect(main).toBeDefined();
    expect(main?.label).toBe('Experto');
    expect(main?.palette).toBe(true);
    expect(main?.keywords).toContain('experto');
    expect(main?.keywords).toContain('tablero principal');
  });

  it('"experto" en palette apunta al tab main (module-route correcto)', () => {
    const actions = getActionsForUser('admin');
    const expertHits = actions.filter(a =>
      a.id === 'main' || a.label.toLowerCase() === 'experto' || a.keywords.includes('experto')
    );
    expect(expertHits.map(a => a.id)).toContain('main');
    expect(getNavigationRoute('main')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'main' });
  });

  it('el alias técnico cost-sheet-editor sigue resolviendo a main (deep-link legacy)', () => {
    expect(getNavigationRoute('cost-sheet-editor')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'main' });
  });
});

describe('GATE 1.4R.1 — Generación Masiva (rename §10)', () => {
  it('no existe "Generación Experta" como label en palette/registro', () => {
    const allLabels = [
      ...flattenNavigation().map(l => l.label),
      ...ACTION_EXTENSIONS.map(e => e.label),
      ...COST_SHEETS_TABS.map(t => t.label),
    ];
    expect(allLabels.filter(l => l.toLowerCase().includes('generación experta'))).toEqual([]);
  });

  it('massive-gen sigue etiquetado "Generación Masiva" y resuelve su tab', () => {
    const mg = COST_SHEETS_TABS.find(t => t.id === 'massive-gen');
    expect(mg?.label).toBe('Generación Masiva');
    expect(getNavigationRoute('massive-gen')).toEqual({ type: 'module', view: 'cost-sheets', tab: 'massive-gen' });
  });
});

describe('GATE 1.4R.1 — Palette semántica (§17)', () => {
  it('las consultas del mandato tienen candidato correcto (sin resultados falsos)', () => {
    const actions = getActionsForUser('admin');
    const byKeyword = (kw: string) =>
      actions.filter(a => a.label.toLowerCase().includes(kw) || a.keywords.some(k => k.includes(kw)));

    // C2-C (FASE C): semántica separada — "guardar ficha" = persistencia real
    // (tool-save-cloud); la descarga JSON es "exportar json" (tool-save).
    expect(byKeyword('guardar ficha').map(a => a.id)).toContain('tool-save-cloud');
    expect(byKeyword('exportar json').map(a => a.id)).toContain('tool-save');
    expect(byKeyword('importar json').map(a => a.id)).toContain('tool-import');
    expect(byKeyword('exportar excel').map(a => a.id)).toContain('tool-export-excel');
    expect(byKeyword('exportar pdf').map(a => a.id)).toContain('tool-export-pdf');
    expect(byKeyword('asistido').map(a => a.id)).toContain('view-assisted');
    expect(byKeyword('informe').map(a => a.id)).toContain('view-reading');
    expect(byKeyword('arena').map(a => a.id)).toContain('arena-fc');
    expect(byKeyword('generación masiva').map(a => a.id)).toContain('massive-gen');
    expect(byKeyword('experto').map(a => a.id)).toContain('main');
  });
});

describe('GATE 1.4R.1 — Breadcrumbs del segundo nivel (§23)', () => {
  const MODULE_PATH = ['OPERACIÓN', 'Costo', 'Fichas de Costo'];

  it('Fichas de Costo → Experto', () => {
    expect(getBreadcrumbForView('cost-sheets', '', 'main').map(i => i.label)).toEqual([...MODULE_PATH, 'Experto']);
  });

  it('Fichas de Costo → Generación Masiva', () => {
    expect(getBreadcrumbForView('cost-sheets', '', 'massive-gen').map(i => i.label)).toEqual([...MODULE_PATH, 'Generación Masiva']);
  });

  it('Fichas de Costo → Análisis de datos (acceso canónico único — CAMBIO 7/8)', () => {
    expect(getBreadcrumbForView('cost-sheets', '', 'cost-analytics').map(i => i.label)).toEqual(['ANÁLISIS', 'Análisis de datos']);
  });

  it('Fichas de Costo → Arena FC', () => {
    expect(getBreadcrumbForView('cost-sheets', '', 'arena-fc').map(i => i.label)).toEqual([...MODULE_PATH, 'Arena FC']);
  });
});

describe('GATE 1.4R.1 — Mapeo de segundo nivel compartido (módulo ↔ móvil)', () => {
  it('moduleTabForCostSection agrupa el scope de ficha bajo Experto', async () => {
    const { moduleTabForCostSection } = await import('@/components/views/terminal/views/cost_sheet/CostSheetModuleNav');
    expect(moduleTabForCostSection('main')).toBe('main');
    expect(moduleTabForCostSection('templates')).toBe('main');
    expect(moduleTabForCostSection('header')).toBe('main');
    expect(moduleTabForCostSection('all-annexes')).toBe('main');
    expect(moduleTabForCostSection('annex-I')).toBe('main');
    expect(moduleTabForCostSection('view-assisted')).toBe('main');
    expect(moduleTabForCostSection('gen-easy')).toBe('gen-easy');
    // MISIÓN FICHAS DE COSTO 2026-12-01 §1: el tab Masiva se retiró del rail;
    // 'massive-gen' (deep-links/paleta) se resuelve dentro de «Generar».
    expect(moduleTabForCostSection('massive-gen')).toBe('gen-easy');
    expect(moduleTabForCostSection('cost-analytics')).toBe('cost-analytics');
    expect(moduleTabForCostSection('arena-fc')).toBe('arena-fc');
    expect(moduleTabForCostSection('steel-calculator')).toBe('steel-calculator');
  });
});

// ───────────────────────────────────────────────────────────────────────
// FASE B — Semántica global y navegación transversal (post GATE 1.4P)
// Tablón → ANÁLISIS (global/transversal) · Ofertas/Clientes → dominio
// Ventas (patrón hub) · Conciliación fuera de navegación con breadcrumb
// honesto · palette sin pistas falsas.
// ───────────────────────────────────────────────────────────────────────

describe('FASE B — Tablón de Noticias (UX-005: GLOBAL/TRANSVERSAL)', () => {
  it('news es hoja de la sección ANÁLISIS (fuera de Gestión de Tiendas)', () => {
    const leaf = flattenNavigation().find(l => l.id === 'news');
    expect(leaf).toBeDefined();
    expect(leaf?.category).toBe('ANÁLISIS');
    expect(leaf?.label).toBe('Tablón de Noticias');
  });

  it('breadcrumb de news se deriva del árbol (sin hub antiguo ni módulo falso)', () => {
    const items = getBreadcrumbForView('news');
    expect(items.map(i => i.label)).toEqual(['ANÁLISIS', 'Tablón de Noticias']);
    expect(items.some(i => i.label === 'Módulo No Disponible')).toBe(false);
  });

  it('news ya no está en el mapa de hubs contextuales (fuente única: árbol)', () => {
    // El mapa es SOLO para vistas contextuales; news es hoja de menú.
    expect(NAVIGATION_MAP['news']).toEqual({ type: 'direct', view: 'news' });
  });

  it('news ya no es vista técnica (TECHNICAL_VIEW_IDS)', () => {
    expect(TECHNICAL_VIEW_IDS).not.toContain('news');
  });

  it('el hub management-hub ya no captura la búsqueda "tablón" (pista retirada)', () => {
    const hub = flattenNavigation().find(l => l.id === 'management-hub');
    expect(hub?.keywords).not.toContain('tablón');
    expect(hub?.description).not.toContain('Tablón');
  });

  it('deep-link universal preservado: roles del tab histórico (incl. operativos)', () => {
    for (const role of ['admin', 'manager', 'encargado', 'clerk', 'usuario', 'warehouse']) {
      expect(isViewAllowedForRole('news', role)).toBe(true);
    }
    // La hoja conserva los roles históricos del tab (GATE 1.4P §3).
    const leaf = flattenNavigation().find(l => l.id === 'news');
    expect(leaf?.roles).toEqual(['admin', 'manager', 'encargado', 'clerk', 'usuario', 'warehouse']);
  });

  it('el Tablón es buscable en palette para roles de gestión y operativos', () => {
    for (const role of ['admin', 'encargado', 'clerk']) {
      const ids = getActionsForUser(role).map(a => a.id);
      expect(ids).toContain('news');
    }
  });

  it('news es única en el menú (sin duplicación de navegación)', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    expect(menuIds.filter(id => id === 'news')).toHaveLength(1);
    const extIds = ACTION_EXTENSIONS.map(e => e.id);
    expect(extIds).not.toContain('news');
  });
});

describe('FASE B — Ofertas en el dominio Ventas (patrón hub, sin duplicar)', () => {
  it('la acción de palette existe y resuelve la vista directa ofertas', () => {
    const ids = getActionsForUser('admin').map(a => a.id);
    expect(ids).toContain('ofertas');
    expect(getNavigationRoute('ofertas')).toEqual({ type: 'direct', view: 'ofertas' });
  });

  it('breadcrumb: OPERACIÓN > Ventas > Opciones > Ofertas (sin Módulo No Disponible)', () => {
    const items = getBreadcrumbForView('ofertas');
    expect(items.map(i => i.label)).toEqual(['OPERACIÓN', 'Ventas', 'Opciones', 'Ofertas']);
    expect(items.some(i => i.label === 'Módulo No Disponible')).toBe(false);
  });

  it('Ofertas NO es hoja de sidebar (patrón Ventas: hub + palette)', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    expect(menuIds).not.toContain('ofertas');
  });

  it('móvil: ofertas sigue marcando el tab Vender como activo', () => {
    const vender = MOBILE_MAIN_TABS.find(t => t.id === 'pos')!;
    expect(vender.activeViews).toContain('ofertas');
  });

  it('Cotizaciones no fue absorbida (coexisten, semánticas distintas)', () => {
    const ids = getActionsForUser('admin').map(a => a.id);
    expect(ids).toContain('quotations');
    expect(ids).toContain('ofertas');
  });
});

describe('FASE B — Clientes: destino canónico único (CRM global en Ventas)', () => {
  it('la acción "clientes" existe y apunta a la vista existente customers', () => {
    const ids = getActionsForUser('admin').map(a => a.id);
    expect(ids).toContain('clientes');
    // Sin tercera implementación: la ruta es la vista CRM ya existente.
    expect(getNavigationRoute('clientes')).toEqual({ type: 'direct', view: 'customers' });
  });

  it('breadcrumb de customers: OPERACIÓN > Ventas > Opciones > Clientes (sin módulo falso)', () => {
    const items = getBreadcrumbForView('customers');
    expect(items.map(i => i.label)).toEqual(['OPERACIÓN', 'Ventas', 'Opciones', 'Clientes']);
    expect(items.some(i => i.label === 'Módulo No Disponible')).toBe(false);
  });

  it('el id customers NO pisa la ruta técnica de IPV (fragmentación preservada, sin regreso)', () => {
    // IPV_ROUTES conserva su tab interna customers (ipv + tab customers).
    // La extensión usa id 'clientes' — DEFINED_ROUTES no introduce la clave
    // 'customers', el master lookup no cambia de manos.
    expect(NAVIGATION_MAP['customers']).toEqual({ type: 'module', view: 'ipv', tab: 'customers' });
    expect(NAVIGATION_MAP['clientes']).toEqual({ type: 'direct', view: 'customers' });
  });

  it('la extensión NO es hoja de sidebar y es mobileHide (patrón hub Ventas)', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    expect(menuIds).not.toContain('clientes');
    const ext = ACTION_EXTENSIONS.find(e => e.id === 'clientes');
    expect(ext?.mobileHide).toBe(true);
  });

  it('móvil: customers activa el tab Vender (cluster comercial, igual que quotations)', () => {
    const vender = MOBILE_MAIN_TABS.find(t => t.id === 'pos')!;
    expect(vender.activeViews).toContain('customers');
  });
});

describe('Reorganización — vistas huérfanas + Ayuda/En desarrollo (fix/navigation-orphaned-development)', () => {
  it('A — Ayuda contiene EXCLUSIVAMENTE el Centro de Ayuda', () => {
    const ayuda = NAVIGATION_SECTIONS.find(s => s.id === 'ayuda');
    expect(ayuda?.children?.map(c => c.id)).toEqual(['help']);
    expect(ayuda?.children?.map(c => c.label)).toEqual(['Centro de Ayuda']);
  });

  it('B — En desarrollo contiene las existentes no integradas (orden por madurez, no alfabético)', () => {
    const desarrollo = NAVIGATION_SECTIONS.find(s => s.id === 'desarrollo');
    // 1. experimentales relacionadas · 2. existentes no integradas · 3. incompletas
    // CP-INFRA-002: pick3-intelligence y wallet retirados del producto activo.
    // CP-INFRA-002b: academy retirado junto con el módulo Academia.
    expect(desarrollo?.children?.map(c => c.id)).toEqual([
      'ipv', 'wiki', 'legal',
    ]);
  });

  it('C — cero vistas huérfanas: cada ViewType renderizable está clasificado (menú/palette/hub/técnica)', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    const paletteIds = SYSTEM_ACTIONS.map(a => a.id);
    // Toda vista con componente real en TerminalShell y sin otra vía de
    // descubrimiento documentada (hub, contextual, chat, calculator) debe
    // ser hoja de menú o extensión de palette.
    for (const orphanCandidate of ['wiki', 'legal']) {
      expect(menuIds).toContain(orphanCandidate);
    }
    // CP-INFRA-002b: academy retirado — ya no es vista de menú.
    expect(menuIds).not.toContain('academy');
    expect(VALID_VIEWS.has('academy')).toBe(false);
    // El conjunto de "huérfana" (componente + deep-link + sin ubicación) está
    // vacío: toda hoja del menú es única y ninguna queda fuera de ambas vías.
    const classified = new Set([...menuIds, ...paletteIds, ...TECHNICAL_VIEW_IDS]);
    for (const view of VALID_VIEWS) {
      // Los wrappers legacy, secciones y submenús no son vistas terminales.
      if (LEGACY_VIEW_ALIASES[view]) continue;
      const isSectionOrHub = [
        'operacion', 'recursos-humanos', 'analisis', 'sistema', 'ayuda', 'desarrollo', 'redes',
        'ventas', 'costo', 'almacen_gestion', 'almacen_operaciones',
        'punto_venta', 'analitica', 'ipv_reporting', 'ipv_operaciones',
        'ipv_datos', 'ipv_procesamiento', 'ipv_avanzado', 'cost_views',
        'cost_gen', 'cost_templates', 'cost_tools', 'costos', 'tienda',
        'ipv_module', 'otros', 'administracion', 'recursos', 'occ',
        // MISIÓN FECHAS DE TRABAJO (2026-10-18): hub «Control operativo»
        'control_operativo',
        // MISIÓN INGRESOS/EGRESOS (2026-10-20): hub «Caja» (submenú wrapper)
        'caja',
        // MISIÓN CP-NAV-FINANCE-REORGANIZATION-001 (2026-11-25): hub
        // «FINANZAS» (renombre del wrapper 'caja', que queda como alias).
        'finanzas',
      ].includes(view);
      if (isSectionOrHub) continue;
      // Vistas con camino documentado (hub/contextual/palette/menú) o
      // placeholder técnico sin componente propio.
      const documentedContextual = [
        'chat', 'calculator', 'sales_catalog', 'cash_report', 'catalog',
        'history', 'lots', 'warehouses', 'stores', 'recepcion',
        'storefront-config', 'ofertas', 'customers',
        // MISIÓN CP-FIN-SUBMAYOR-001 (2026-11-30): vista contextual del
        // módulo financiero — se alcanza desde Estados Financieros
        // («Consultar submayor») y desde el drilldown de categoría
        // («Ver todos los movimientos»); deep-link /?view=fin-submayor.
        'fin-submayor',
      ];
      if (documentedContextual.includes(view)) continue;
      // Lo restante debe ser hoja de menú o extensión.
      expect(classified.has(view) || menuIds.includes(view) || paletteIds.includes(view)).toBe(true);
    }
  });

  it('D — integridad: ViewType/label/ruta de cada vista trasladada, sin duplicados', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    // Aparecen UNA sola vez (sin duplicados por id).
    for (const id of ['help', 'wiki', 'legal', 'ipv']) {
      expect(menuIds.filter(x => x === id)).toHaveLength(1);
    }
    // Ninguna coexiste en otra sección (categoría única).
    const categories = Object.fromEntries(flattenNavigation().map(l => [l.id, l.category]));
    expect(categories['help']).toBe('AYUDA');
    for (const id of ['wiki', 'legal', 'ipv']) {
      expect(categories[id]).toBe('EN DESARROLLO');
    }
    // Sin duplicados por label en hojas + extensiones.
    const labels = [
      ...flattenNavigation().map(l => l.label),
      ...ACTION_EXTENSIONS.map(e => e.label),
    ];
    expect(new Set(labels).size).toBe(labels.length);
    // Deep-links intactos (rutas directas, sin tab ni redirección).
    for (const id of ['help', 'wiki', 'legal']) {
      expect(getNavigationRoute(id)).toEqual({ type: 'direct', view: id });
    }
  });

  it('E — sidebar filtrado por rol: EN DESARROLLO solo visible para admin (COSTPRO 4)', () => {
    // clerk (no admin): la sección DESAPARECE COMPLETA — sin entradas propias
    // ni heredadas; el grupo vacío se elimina del árbol filtrado.
    const clerkTree = filterModulesByRole(SIDEBAR_STRUCTURE, 'clerk');
    expect(clerkTree.find(g => g.id === 'desarrollo')).toBeUndefined();
    expect(clerkTree.find(g => g.id === 'ayuda')?.children?.map(c => c.id)).toEqual(['help']);
    // admin: las 3 entradas restantes (CP-INFRA-002: pick3, wallet y bank-reconciliation
    // retirados; CP-INFRA-002b: academy retirado).
    const adminTree = filterModulesByRole(SIDEBAR_STRUCTURE, 'admin');
    expect(adminTree.find(g => g.id === 'desarrollo')?.children?.map(c => c.id)).toEqual([
      'ipv', 'wiki', 'legal',
    ]);
  });

  it('F — breadcrumbs derivados del árbol (sin sección antigua ni Módulo No Disponible)', () => {
    expect(getBreadcrumbForView('help').map(i => i.label)).toEqual(['AYUDA', 'Centro de Ayuda']);
    expect(getBreadcrumbForView('wiki').map(i => i.label)).toEqual(['EN DESARROLLO', 'Wiki']);
    expect(getBreadcrumbForView('academy').map(i => i.label)).not.toEqual(['EN DESARROLLO', 'Academia']);
    expect(getBreadcrumbForView('legal').map(i => i.label)).toEqual(['EN DESARROLLO', 'Marco Legal']);
    // CP-INFRA-002b: academy ya no tiene breadcrumb de menú — la vista fue retirada.
    for (const view of ['help', 'wiki', 'legal']) {
      expect(getBreadcrumbForView(view).some(i => i.label === 'Módulo No Disponible')).toBe(false);
    }
  });

  it('G — palette por rol: TODA la sección EN DESARROLLO solo admin (COSTPRO 4)', () => {
    const clerkIds = getActionsForUser('clerk').map(a => a.id);
    for (const id of ['ipv', 'wiki', 'legal']) {
      expect(clerkIds).not.toContain(id);
    }
    const adminIds = getActionsForUser('admin').map(a => a.id);
    for (const id of ['ipv', 'wiki', 'legal']) {
      expect(adminIds).toContain(id);
    }
    // CP-INFRA-002b: academy ya no es accesible por palette para ningún rol.
    for (const ids of [clerkIds, adminIds]) {
      expect(ids).not.toContain('academy');
    }
  });

  it('H — sheet móvil derivado: la misma fuente para desktop y móvil (sin listas paralelas)', () => {
    // Las entradas viven en NAVIGATION_SECTIONS (el sheet móvil las recoge
    // por sección; ninguna declara mobileHide).
    const desarrollo = NAVIGATION_SECTIONS.find(s => s.id === 'desarrollo');
    for (const child of desarrollo?.children ?? []) {
      expect(child.mobileHide).toBeFalsy();
    }
    // La sección declara la regla UNA vez (heredada por las entradas sin
    // roles propios): COSTPRO 4 — mandato admin-only.
    expect(desarrollo?.roles).toEqual(['admin']);
    expect(desarrollo?.children?.find(c => c.id === 'ipv')?.roles).toEqual(['admin']);
  });
});

// CP-INFRA-002 (2026-10-23): el describe FASE B de Conciliación Bancaria fue retirado
// junto con la vista (módulo fuera del producto activo; git revert lo restaura).

describe('FASE B — Palette sin pistas falsas (dispatch por route.view)', () => {
  it('acciones con id ≠ view resuelven el ViewType canónico', () => {
    // Pista falsa preexistente corregida: accounts-receivable despacha a la
    // vista real, no al id crudo.
    expect(getNavigationRoute('accounts-receivable')).toEqual({ type: 'direct', view: 'accounts_receivable' });
    expect(getNavigationRoute('accounts-payable')).toEqual({ type: 'direct', view: 'accounts_payable' });
  });

  it('las consultas naturales del mandato tienen candidato correcto', () => {
    const actions = getActionsForUser('admin');
    const byKeyword = (kw: string) =>
      actions.filter(a => a.label.toLowerCase().includes(kw) || a.keywords.some(k => k.includes(kw)));

    expect(byKeyword('tablón').map(a => a.id)).toContain('news');
    expect(byKeyword('noticias').map(a => a.id)).toContain('news');
    expect(byKeyword('noticias económicas').map(a => a.id)).toContain('news');
    expect(byKeyword('información').map(a => a.id)).toContain('news');
    expect(byKeyword('ofertas').map(a => a.id)).toContain('ofertas');
    expect(byKeyword('clientes').map(a => a.id)).toContain('clientes');
    // CP-INFRA-002: la búsqueda de «conciliación» ya no listará bank-reconciliation
    // (vista retirada); IPV sigue cubriendo la conciliación experimental.
    expect(byKeyword('ipv').map(a => a.id)).toContain('ipv');
  });

  it('"caja" sigue resolviendo UNA acción (sin contaminación de keywords)', () => {
    const actions = getActionsForUser('clerk');
    const matching = actions.filter(a =>
      a.label.toLowerCase().includes('caja') || a.keywords.includes('caja')
    );
    expect(matching.map(a => a.id)).toEqual(['cash']);
  });
});

describe('FASE B — Hub Gestión de Tiendas sin el Tablón', () => {
  it('el hub sigue siendo hoja de menú alcanzable (desktop y sheet móvil)', () => {
    const menuIds = flattenNavigation().map(l => l.id);
    expect(menuIds).toContain('management-hub');
    // La Vitrina sigue siendo descubrible (extensión de palette preexistente).
    const extIds = ACTION_EXTENSIONS.map(e => e.id);
    expect(extIds).toContain('storefront-config');
  });

  it('ninguna vista conocida de las 4 capacidades cae en Módulo No Disponible', () => {
    for (const view of ['news', 'ofertas', 'customers']) {
      const items = getBreadcrumbForView(view);
      expect(items.some(i => i.label === 'Módulo No Disponible')).toBe(false);
    }
  });
});
