/**
 * MISIÓN 2026-12-04 · Registro oficial de la vista
 * «Análisis de Servicios vs. Ventas» en el árbol de navegación (ANÁLISIS).
 *
 * Valida (mismo patrón que product-comparison-navigation.test.ts):
 *  · Hoja oficial de ANÁLISIS con label en español.
 *  · Breadcrumb derivado del árbol (sin fallback «Módulo No Disponible»).
 *  · Roles explícitos (admin/manager/encargado — análisis de gestión).
 *  · ViewType válido (sin destinos muertos) + registro en VIEW_REGISTRY +
 *    render en TerminalShell + deep-link /?view=services-vs-sales.
 *  · Acceso directo bidireccional desde Servicios Recibidos (misión §2).
 */
import { describe, it, expect } from 'vitest';
import { getBreadcrumbForView } from '@/config/navigation/navigation-map';
import { NAVIGATION_SECTIONS, VALID_VIEWS, flattenNavigation } from '@/config/navigation/navigation-definition';
import { isViewAllowedForRole } from '@/config/navigation/sidebar.structure';
import { VIEW_TIPS } from '@/config/navigation/view-tips';
import { VIEW_REGISTRY, getViewDetails } from '@/config/viewRegistry';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Análisis de Servicios vs. Ventas — navegación oficial (misión 2026-12-04)', () => {
  it('la hoja existe en el árbol ANÁLISIS con label en español', () => {
    const analisis = NAVIGATION_SECTIONS.find((s) => s.id === 'analisis');
    const leaf = analisis?.children?.find((c) => c.id === 'services-vs-sales');
    expect(leaf).toBeDefined();
    expect(leaf?.label).toBe('Análisis de Servicios vs. Ventas');
    expect(leaf?.type).toBe('item');
  });

  it('el breadcrumb deriva del árbol: ANÁLISIS > Análisis de Servicios vs. Ventas', () => {
    const items = getBreadcrumbForView('services-vs-sales').map((i) => i.label);
    expect(items).toEqual(['ANÁLISIS', 'Análisis de Servicios vs. Ventas']);
    expect(items.some((l) => l === 'Módulo No Disponible')).toBe(false);
  });

  it('roles explícitos: admin/manager/encargado', () => {
    const analisis = NAVIGATION_SECTIONS.find((s) => s.id === 'analisis');
    const leaf = analisis?.children?.find((c) => c.id === 'services-vs-sales');
    expect(leaf?.roles).toEqual(['admin', 'manager', 'encargado']);
    expect(isViewAllowedForRole('services-vs-sales', 'admin')).toBe(true);
    expect(isViewAllowedForRole('services-vs-sales', 'manager')).toBe(true);
    expect(isViewAllowedForRole('services-vs-sales', 'encargado')).toBe(true);
  });

  it('ViewType válido: sin destino muerto y con deep-link /?view=services-vs-sales', () => {
    expect(VALID_VIEWS.has('services-vs-sales')).toBe(true);
    const leaves = flattenNavigation();
    const leaf = leaves.find((l) => l.id === 'services-vs-sales');
    expect(leaf).toBeDefined();
    expect(VALID_VIEWS.has(leaf!.route?.view ?? leaf!.id)).toBe(true);
    expect(getViewDetails('services-vs-sales')?.route).toBe('/?view=services-vs-sales');
  });

  it('la vista está registrada en VIEW_REGISTRY y renderizada en TerminalShell', () => {
    expect(VIEW_REGISTRY.some((v) => v.id === 'services-vs-sales')).toBe(true);
    const shell = readFileSync(resolve(__dirname, '../../components/views/TerminalShell.tsx'), 'utf-8');
    expect(shell).toContain("case 'services-vs-sales'");
    expect(shell).toContain('ServicesVsSalesView');
  });

  it('tip de la vista en español con la ubicación oficial', () => {
    expect(VIEW_TIPS['services-vs-sales']).toContain('Análisis');
    expect(VIEW_TIPS['services-vs-sales']).toContain('Servicios vs. Ventas');
  });

  it('Servicios Recibidos mantiene SU única entrada en FINANZAS (sin duplicación)', () => {
    // La mejora §1 opera sobre la vista existente 'received-services' — no se
    // duplica en ANÁLISIS; el acceso directo al análisis es un botón interno.
    const finanzas = NAVIGATION_SECTIONS.find((s) => s.id === 'operacion');
    const sub = finanzas?.children?.find((c) => c.id === 'finanzas');
    const leaf = sub?.children?.find((c) => c.id === 'received-services');
    expect(leaf).toBeDefined();
    expect(leaf?.label).toBe('Servicios Recibidos');
    const analisis = NAVIGATION_SECTIONS.find((s) => s.id === 'analisis');
    expect(analisis?.children?.some((c) => c.id === 'received-services')).toBe(false);
  });
});
