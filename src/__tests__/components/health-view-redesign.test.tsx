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

  it('10. Fuentes desactualizadas → aviso de regeneración visible en Resumen', () => {
    const staleModel: EngineeringControlResponse = {
      model,
      freshness: {
        staleSources: [{ path: 'docs/governance/OPEN-ITEMS.md' }],
        unverifiable: [],
      },
    };
    renderLayout({ model: staleModel });
    expect(screen.getByRole('alert').textContent).toContain('OPEN-ITEMS.md');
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
