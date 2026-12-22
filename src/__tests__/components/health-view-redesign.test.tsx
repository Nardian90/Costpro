import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';
import fs from 'fs';
import path from 'path';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Centro de control de Salud.
 *
 * Contrato verificado:
 *   1. Solo existen las pestañas Resumen, Mapa, Hallazgos y Roadmap (AC-02).
 *   2. Conocimiento y Documentación desaparecen de Salud (AC-03) sin afectar
 *      la vista de Ayuda del registro de vistas.
 *   3. La cabecera conserva las comprobaciones operativas honestas (AC-14):
 *      N/M comprobaciones, versión real, latencias con semántica y refresco
 *      con guardia.
 *   4. El modelo de ingeniería alimenta las pestañas de Mapa/Hallazgos/Roadmap;
 *      su ausencia se declara sin derribar las comprobaciones operativas.
 *   5. Navegación cruzada: componente/misión → hallazgo (pestaña Hallazgos).
 */

import { HealthLayout } from '@/components/views/health/HealthLayout';
import type { HealthData } from '@/components/views/health/hooks/useHealthData';
import type { EngineeringControlResponse } from '@/lib/engineering-control/schema';
import { EngineeringControlModelSchema } from '@/lib/engineering-control/schema';

const modelJson = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'src/generated/engineering-control-model.json'), 'utf8')
);
const model = EngineeringControlModelSchema.parse(modelJson);
const modelResponse: EngineeringControlResponse = {
  model,
  freshness: { staleSources: [], unverifiable: [] },
};

function fixture(overrides: Partial<HealthData> = {}): HealthData {
  return {
    app: { version: '0.2.0', environment: 'test' },
    generatedAt: '2026-12-22T12:00:00.000Z',
    checks: {
      api: { name: 'API', status: 'ok', latencyMs: 5, checkedAt: '2026-12-22T12:00:00.000Z', detail: 'Endpoint operativo' },
      database: { name: 'Base de datos', status: 'ok', latencyMs: 120, checkedAt: '2026-12-22T12:00:00.000Z', detail: 'Consulta de solo lectura completada' },
      auth: { name: 'Sesión', status: 'ok', latencyMs: null, checkedAt: '2026-12-22T12:00:00.000Z', detail: 'Sesión de administrador validada' },
    },
    checkSummary: { total: 3, passed: 3, failed: 0, status: 'ok' },
    knowledgeSources: [],
    sourcesSummary: { total: 5, ok: 5, failed: 0 },
    contentSummary: null,
    docsList: [],
    docsSummary: { count: 0 },
    ...overrides,
  };
}

function renderLayout(props: Partial<Parameters<typeof HealthLayout>[0]> = {}) {
  const onRefresh = vi.fn();
  const onModelRefresh = vi.fn();
  const utils = render(
    <HealthLayout
      data={fixture()}
      onRefresh={onRefresh}
      isRefreshing={false}
      refreshState="ok"
      dataStale={false}
      error={null}
      lastRefresh={new Date('2026-12-22T12:00:00')}
      model={modelResponse}
      modelError={null}
      onModelRefresh={onModelRefresh}
      modelLastSync={new Date('2026-12-22T12:05:00')}
      {...props}
    />
  );
  return { ...utils, onRefresh, onModelRefresh };
}

describe('Salud — Centro de control (4 pestañas)', () => {
  it('1. Solo muestra Resumen, Mapa, Hallazgos y Roadmap como pestañas primarias', () => {
    renderLayout();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Resumen', 'Mapa', 'Hallazgos', 'Roadmap']);
    expect(tabs).toHaveLength(4);
  });

  it('2. Conocimiento y Documentación desaparecen de la vista Salud', () => {
    renderLayout();
    for (const removed of ['Conocimiento', 'Documentación', 'Explorador de Ayuda', 'Fuentes de conocimiento']) {
      expect(screen.queryByText(new RegExp(removed, 'i'))).toBeNull();
    }
  });

  it('3. La vista de Ayuda sigue existiendo en el registro (no se eliminó el recurso)', () => {
    const registry = fs.readFileSync(path.join(process.cwd(), 'src/config/viewRegistry.ts'), 'utf8');
    expect(registry).toMatch(/id:\s*"help"/);
    expect(registry).toMatch(/Centro de ayuda/);
  });

  it('4. Cabecera con comprobaciones honestas: N/M, versión real, latencias y nota de no-suma', () => {
    renderLayout();
    expect(screen.getByText('Salud del Sistema')).toBeInTheDocument();
    expect(screen.getByText('Operativo')).toBeInTheDocument();
    expect(screen.getByText('3/3 comprobaciones')).toBeInTheDocument();
    expect(screen.getAllByText('v0.2.0').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Respuesta del endpoint 5 ms/)).toBeInTheDocument();
    expect(screen.getByText(/BD 120 ms/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Refrescar núcleo/i })).toBeInTheDocument();
    // Sin métricas del host ni puntuación global.
    expect(screen.queryByText(/uptime/i)).toBeNull();
    expect(screen.queryByText(/Integridad 100/i)).toBeNull();
  });

  it('5. Resumen separa salud operativa (en vivo) de salud de ingeniería (read model)', () => {
    renderLayout();
    expect(screen.getByText(/comprobación en vivo/i)).toBeInTheDocument();
    expect(screen.getByText(/Salud del producto · ingeniería/i)).toBeInTheDocument();
    // Cifras del read model con su fotografía.
    expect(screen.getAllByText(new RegExp(String(model.executive.totalActive))).length).toBeGreaterThan(0);
    // Prohibido: puntuación global 0-100 inventada.
    expect(screen.queryByText(/score/i)).toBeNull();
    expect(screen.queryByText(/puntuación global del producto/i)).toBeNull();
  });

  it('6. Navegación entre las 4 pestañas sin perder el estado del modelo', () => {
    renderLayout();
    // Mapa
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Mapa/i }));
    expect(screen.getByText(/Mapa del producto/i)).toBeInTheDocument();
    // Hallazgos
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Hallazgos/i }));
    expect(screen.getByText(`${model.openItems.length} de ${model.openItems.length} ítems mostrados.`)).toBeInTheDocument();
    // Roadmap
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Roadmap/i }));
    expect(screen.getByText(/Roadmap de ingeniería/i)).toBeInTheDocument();
    // Resumen (de vuelta)
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Resumen/i }));
    expect(screen.getByText(/comprobación en vivo/i)).toBeInTheDocument();
  });

  it('7. Modelo de ingeniería ausente → declarado sin derribar las comprobaciones operativas', () => {
    renderLayout({ model: null, modelError: 'Error 503' });
    expect(screen.getByText('Operativo')).toBeInTheDocument(); // runtime sigue en pie
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Mapa/i }));
    expect(screen.getByText(/no está disponible ahora mismo/i)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Reintentar/i }).length).toBeGreaterThanOrEqual(1);
  });

  it('8. Refresco fallido con lectura previa → «Datos anteriores» y error visible', () => {
    renderLayout({
      refreshState: 'failed',
      dataStale: true,
      error: 'Error 500: Internal Server Error',
    });
    expect(screen.getByText('Datos anteriores')).toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText(/Error 500: Internal Server Error/)).toBeInTheDocument();
  });

  it('9. El botón queda deshabilitado durante la comprobación', () => {
    renderLayout({ isRefreshing: true, refreshState: 'refreshing' });
    const buttons = screen.getAllByRole('button', { name: /Comprobando/i });
    expect(buttons.length).toBeGreaterThanOrEqual(1);
    for (const button of buttons) {
      expect(button).toBeDisabled();
    }
  });

  it('10. Fuentes desactualizadas → aviso «Fuentes desactualizadas» diferenciado en Resumen', () => {
    const staleModel: EngineeringControlResponse = {
      model,
      freshness: {
        staleSources: [{ path: 'docs/governance/OPEN-ITEMS.md' }],
        unverifiable: [],
      },
    };
    renderLayout({ model: staleModel });
    const alert = screen.getByTestId('freshness-stale');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('Fuentes desactualizadas');
    expect(alert.textContent).toContain('OPEN-ITEMS.md');
    // Estado diferenciado: NO aparece «Frescura no verificable» ni frescura OK.
    expect(screen.queryByTestId('freshness-unverifiable')).toBeNull();
    expect(screen.queryByTestId('freshness-ok')).toBeNull();
  });

  it('10b. Fuente no verificable → «Frescura no verificable», sin declarar el modelo actualizado', () => {
    const unverifiableModel: EngineeringControlResponse = {
      model,
      freshness: {
        staleSources: [],
        unverifiable: [{ path: 'docs/governance/QUALITY-BASELINE.md' }],
      },
    };
    renderLayout({ model: unverifiableModel });
    const alert = screen.getByTestId('freshness-unverifiable');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('Frescura no verificable');
    expect(alert.textContent).toContain('QUALITY-BASELINE.md');
    // Estado diferenciado: no es «desactualizada» (no se leyó) ni frescura OK.
    expect(screen.queryByTestId('freshness-stale')).toBeNull();
    expect(screen.queryByTestId('freshness-ok')).toBeNull();
  });

  it('10c. Desactualizadas y no verificables simultáneamente → AMBOS avisos visibles', () => {
    const mixedModel: EngineeringControlResponse = {
      model,
      freshness: {
        staleSources: [{ path: 'docs/governance/OPEN-ITEMS.md' }],
        unverifiable: [{ path: 'docs/quality/business-rules/risk-register.json' }],
      },
    };
    renderLayout({ model: mixedModel });
    expect(screen.getByTestId('freshness-stale').textContent).toContain('Fuentes desactualizadas');
    expect(screen.getByTestId('freshness-unverifiable').textContent).toContain('Frescura no verificable');
    expect(screen.queryByTestId('freshness-ok')).toBeNull();
  });

  it('10d. Todas las fuentes comprobadas y coincidentes → «Frescura verificada» ACOTADA a las fuentes proyectadas (hallazgo Codex 2026-12-23)', () => {
    renderLayout(); // modelResponse trae staleSources y unverifiable vacíos.
    const ok = screen.getByTestId('freshness-ok');
    expect(ok.textContent).toContain('Frescura verificada');
    // La afirmación queda acotada a las fuentes PROYECTADAS (derivadas del
    // texto): el modelo real tiene 7 derived + 4 solo-hash. El texto antiguo
    // («las N fuentes canónicas se releeron y TODAS coinciden») sobreafirmaba:
    // un hash vigente de una fuente solo-hash NO certifica su proyección manual.
    expect(ok.textContent).toContain('PROYECTADAS');
    expect(ok.textContent).toContain('7');
    expect(ok.textContent).toContain('4 restantes son solo-hash');
    expect(ok.textContent).not.toMatch(/todas coinciden/);
    expect(screen.queryByTestId('freshness-stale')).toBeNull();
    expect(screen.queryByTestId('freshness-unverifiable')).toBeNull();
  });

  it('10f. Nota PERMANENTE de fuentes solo-hash: visible con frescura OK y con fuentes desactualizadas, nunca afirma proyección derivada', () => {
    // Estado OK: la nota sigue visible (un hash vigente de QUALITY-BASELINE/
    // PRODUCT-STATUS/DOMAIN-MATRIX/DATA-ACCESS-MAP no certifica que las
    // constantes manuales —QUALITY_FIGURES/MISSION_HISTORY/COMPONENT_SEEDS—
    // reflejen el documento actual).
    const okRender = renderLayout();
    const note = screen.getByTestId('freshness-hashonly');
    expect(note.textContent).toContain('4 fuentes solo-hash');
    for (const path of [
      'docs/governance/QUALITY-BASELINE.md',
      'docs/governance/PRODUCT-STATUS.md',
      'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DOMAIN-MATRIX.md',
      'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DATA-ACCESS-MAP.md',
    ]) {
      expect(note.textContent).toContain(path);
    }
    expect(note.textContent).toContain('NO se derivan del texto');
    expect(note.textContent).toContain('regenerar el modelo Y revisar la proyección');
    okRender.unmount();

    // Estado desactualizado: la nota permanece (limitación permanente, no un
    // estado de frescura que desaparezca al regenerar).
    const staleModel: EngineeringControlResponse = {
      model,
      freshness: {
        staleSources: [{ path: 'docs/governance/OPEN-ITEMS.md' }],
        unverifiable: [],
      },
    };
    const staleRender = renderLayout({ model: staleModel });
    expect(screen.getByTestId('freshness-hashonly')).toBeTruthy();
    staleRender.unmount();
  });

  it('10e. Procedencia diferenciada: fotografía ≠ commit de generación ≠ fecha de generación ≠ última consulta', () => {
    renderLayout();
    const text = document.body.textContent ?? '';
    // Los CUATRO datos de procedencia están presentes y diferenciados:
    expect(text).toContain('Fotografía documental');
    expect(text).toContain(`Commit de generación`);
    expect(text).toContain('Modelo generado');
    expect(text).toContain('Última consulta API');
    // Fotografía documental: fecha + SHA de la foto (d982c8ce0, del README).
    expect(text).toContain(model.snapshot.date);
    expect(text).toContain(model.snapshot.sha.slice(0, 10));
    // SHA del commit desde el que se generó el modelo (0f5c01465e…).
    expect(text).toContain(model.meta.sourceCommit.slice(0, 10));
    // El SHA de la fotografía y el del commit de generación son DIFERENTES
    // (confundirlos sería una afirmación falsa de procedencia).
    expect(model.snapshot.sha.slice(0, 10)).not.toBe(model.meta.sourceCommit.slice(0, 10));
  });

  it('10f. Contador P0 visible incluso cuando es cero (sin infravalorar futuros críticos)', () => {
    // El registro real NO tiene P0 hoy: el Resumen debe mostrar «0 P0» igualmente.
    expect(model.executive.p0).toBe(0);
    renderLayout();
    const detail = screen.getByText(new RegExp(`^${model.executive.p0} P0 · ${model.executive.p1} P1 · ${model.executive.p2} P2 · ${model.executive.p3} P3$`));
    expect(detail).toBeInTheDocument();
  });

  it('10g. Con P0 > 0 el Resumen refleja criticidad (fixture sintética, sin tocar fuentes)', () => {
    const p0Model: EngineeringControlResponse = {
      model: { ...model, executive: { ...model.executive, p0: 2, totalActive: model.executive.totalActive + 2 } },
      freshness: { staleSources: [], unverifiable: [] },
    };
    renderLayout({ model: p0Model });
    expect(screen.getByText(/^2 P0 · /)).toBeInTheDocument();
    // El modelo real no fue mutado por la fixture.
    expect(model.executive.p0).toBe(0);
  });

  it('11. Navegación cruzada desde Hallazgos al abrir un ítem desde otra pestaña', () => {
    renderLayout();
    // El tab de Hallazgos muestra los IDs de los ítems (accesibles al hacer clic).
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Hallazgos/i }));
    const firstItem = model.openItems[0];
    const itemButton = screen.getByRole('button', { name: new RegExp(`Abrir detalle de ${firstItem.id}`) });
    fireEvent.click(itemButton);
    // El drawer de detalle se abre con la ficha completa.
    expect(screen.getByText('Criterios de aceptación')).toBeInTheDocument();
  });
});
