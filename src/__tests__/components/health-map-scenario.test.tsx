import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';
import fs from 'fs';
import path from 'path';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Mapa y simulador de escenarios.
 *
 * Contrato verificado:
 *   1. El mapa refleja módulos REALES (vistas del registry agrupadas por capa)
 *      con conteos del inventario medido (AC-04).
 *   2. El panel lateral lista vistas/rutas/servicios/datos, problemas, riesgos,
 *      tests y evidencia del componente seleccionado (AC-05), y navega al
 *      hallazgo asociado.
 *   3. Filtros de salud: todos / verificados / atención / sin resolver / no
 *      evaluados.
 *   4. La selección de escenario NO muta el estado real (AC-07): el modelo
 *      queda intacto, el panel muestra el hipotético, y el reset lo revierte.
 *   5. Sin proyección numérica inventada: impacto cualitativo + porqué (AC-08).
 */

import { MapTab } from '@/components/views/health/tabs/MapTab';
import { FindingsTab } from '@/components/views/health/tabs/FindingsTab';
import { ScenarioPanel, isScenarioEligible, qualitativeImpact } from '@/components/views/health/components/ScenarioPanel';
import type { EngineeringControlResponse, OpenItem } from '@/lib/engineering-control/schema';
import { EngineeringControlModelSchema } from '@/lib/engineering-control/schema';

const modelJson = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'src/generated/engineering-control-model.json'), 'utf8')
);
const model = EngineeringControlModelSchema.parse(modelJson);
const modelResponse: EngineeringControlResponse = {
  model,
  freshness: { staleSources: [], unverifiable: [] },
};

// Copia profunda para verificar que la UI no muta el modelo.
const deepModel = (): EngineeringControlResponse => ({
  model: JSON.parse(JSON.stringify(model)),
  freshness: { staleSources: [], unverifiable: [] },
});

describe('Mapa del producto', () => {
  it('1. Renderiza las 5 capas con componentes reales y el inventario medido', () => {
    render(<MapTab model={modelResponse} onOpenFinding={vi.fn()} />);
    expect(screen.getByText('Mapa del producto')).toBeInTheDocument();
    const layerNames = ['Experiencia / UI', 'API / Contratos', 'Servicios de dominio', 'Datos / Seguridad', 'Plataforma / Operaciones'];
    for (const name of layerNames) {
      expect(screen.getByRole('region', { name: new RegExp(`Capa ${name}`) })).toBeInTheDocument();
    }
    // Inventario medido con SHA.
    expect(
      screen.getByText(
        new RegExp(
          `${model.map.inventory.viewsInRegistry} vistas · ${model.map.inventory.apiRoutes} rutas API`
        )
      )
    ).toBeInTheDocument();
  });

  it('2. El panel lateral muestra las relaciones del componente y navega al hallazgo', () => {
    const onOpenFinding = vi.fn();
    render(<MapTab model={modelResponse} onOpenFinding={onOpenFinding} />);
    // Seleccionar un componente con problemas, tests y evidencia (finanzas).
    const card = screen.getByRole('button', { name: /Central financiera y caja/i });
    fireEvent.click(card);
    const panel = screen.getByRole('complementary', { name: /Detalle de/ });
    expect(within(panel).getByText(/Problemas vinculados/i)).toBeInTheDocument();
    expect(within(panel).getByText('Pruebas (cifra citada por dominio)')).toBeInTheDocument();
    expect(within(panel).getByText('Evidencia')).toBeInTheDocument();
    // Navegación componente → hallazgo (primer botón de la lista).
    const findingButtons = within(panel).getAllByRole('button', { name: new RegExp('Ver en Hallazgos') });
    fireEvent.click(findingButtons[0]);
    const firstLinked = model.map.components.find((c) => c.id === 'exp-finanzas')!.openItems[0];
    expect(onOpenFinding).toHaveBeenCalledWith(firstLinked);
    // Cerrar el panel.
    fireEvent.click(within(panel).getByRole('button', { name: 'Cerrar detalle' }));
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('3. Filtros de salud reducen los componentes visibles (sin resolver)', () => {
    render(<MapTab model={modelResponse} onOpenFinding={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Sin resolver$/i }));
    const unresolved = model.map.components.filter((c) => c.health === 'unresolved');
    for (const component of unresolved) {
      expect(screen.getByText(component.title)).toBeInTheDocument();
    }
    const resolved = model.map.components.filter((c) => c.health === 'verified');
    for (const component of resolved) {
      expect(screen.queryByText(component.title)).toBeNull();
    }
    expect(unresolved.length).toBeGreaterThan(0);
    expect(resolved.length).toBeGreaterThan(0);
  });

  it('4. Leyenda compacta con los 5 estados de salud', () => {
    render(<MapTab model={modelResponse} onOpenFinding={vi.fn()} />);
    for (const label of ['Verificado', 'Parcial', 'Atención', 'Sin resolver', 'No evaluado']) {
      // La leyenda y los filtros comparten vocabulario: ambos deben existir.
      expect(screen.getAllByText(new RegExp(`^${label}$`)).length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('Simulador de escenarios', () => {
  const eligible = model.openItems.filter((i) => isScenarioEligible(i));

  it('5. Solo los ítems activos son seleccionables (no resueltos ni aceptados)', () => {
    for (const item of model.openItems) {
      expect(isScenarioEligible(item)).toBe(item.active);
    }
    expect(eligible.length).toBe(model.executive.totalActive);
  });

  it('6. La selección construye una hipótesis SIN mutar el modelo real (AC-07)', () => {
    const original = deepModel();
    const before = JSON.stringify(original.model);
    const selected = new Set<string>(eligible.slice(0, 3).map((i) => i.id));
    const { container } = render(
      <ScenarioPanel model={original.model} selectedIds={selected} onReset={vi.fn()} />
    );
    // El panel declara explícitamente que es hipotético y muestra el restante.
    expect(container.textContent).toContain('Escenario hipotético');
    expect(screen.getByText(/Escenario hipotético — simulación/i)).toBeInTheDocument();
    expect(screen.getByText(`${Math.max(0, model.executive.totalActive - 3)}`)).toBeInTheDocument();
    // El modelo original queda INTACTO tras el render.
    expect(JSON.stringify(original.model)).toBe(before);
    // Ningún ítem cambió de estado por estar seleccionado.
    for (const id of selected) {
      const item = original.model.openItems.find((i) => i.id === id) as OpenItem;
      expect(item.status).not.toBe('CLOSED_VERIFIED');
      expect(item.status).not.toBe('RESOLVED_PENDING_VERIFICATION');
      expect(item.active).toBe(true);
    }
  });

  it('7. Proyección numérica prohibida: impacto cualitativo con porqué (AC-08)', () => {
    const selected = new Set<string>(eligible.slice(0, 2).map((i) => i.id));
    render(<ScenarioPanel model={model} selectedIds={selected} onReset={vi.fn()} />);
    expect(screen.getByText(/Impacto esperado por ítem \(cualitativo\)/i)).toBeInTheDocument();
    // Sin porcentajes de mejora inventados.
    const panel = screen.getByRole('region', { name: /Escenario hipotético/i });
    expect(within(panel).queryByText(/% de mejora/i)).toBeNull();
    expect(within(panel).queryByText(/\+\d+%/)).toBeNull();
    // Explica por qué no hay proyección numérica.
    expect(within(panel).getByText(/ningún ítem reúne baseline \+ objetivo \+ método/i)).toBeInTheDocument();
  });

  it('8. El reset revierte la selección (reversible)', () => {
    const onReset = vi.fn();
    const selected = new Set<string>(eligible.slice(0, 2).map((i) => i.id));
    render(<ScenarioPanel model={model} selectedIds={selected} onReset={onReset} />);
    fireEvent.click(screen.getByRole('button', { name: /Reiniciar escenario/i }));
    expect(onReset).toHaveBeenCalledTimes(1);
    // Con selección vacía vuelve al estado de ayuda.
    render(<ScenarioPanel model={model} selectedIds={new Set()} onReset={onReset} />);
    expect(screen.getByText(/Simulador de escenarios:/i)).toBeInTheDocument();
  });

  it('9. El checkbox del hallazgo alterna la selección sin escribir nada', () => {
    const onReset = vi.fn();
    render(<FindingsTab model={modelResponse} focusItemId={null} onFocusHandled={undefined} />);
    const firstEligible = eligible[0];
    const checkbox = screen.getByRole('checkbox', { name: new RegExp(`Incluir ${firstEligible.id} en escenario`) });
    fireEvent.click(checkbox);
    // El panel de escenario aparece con la selección y el resto hipotético.
    expect(screen.getByText(/Escenario hipotético — simulación/i)).toBeInTheDocument();
    expect(screen.getByText(`${model.executive.totalActive - 1}`)).toBeInTheDocument();
    // Deseleccionar revierte.
    fireEvent.click(checkbox);
    expect(screen.getByText(/Simulador de escenarios:/i)).toBeInTheDocument();
    expect(onReset).not.toHaveBeenCalled();
  });

  it('10. Los ítems resueltos sin verificar no ofrecen checkbox de escenario', () => {
    render(<FindingsTab model={modelResponse} focusItemId={null} onFocusHandled={undefined} />);
    const rsv = model.openItems.find((i) => i.status === 'RESOLVED_PENDING_VERIFICATION');
    if (rsv) {
      expect(screen.queryByRole('checkbox', { name: new RegExp(`Incluir ${rsv.id} en escenario`) })).toBeNull();
    }
  });

  it('11. Los riesgos formales se referencian, no se duplican como hallazgos', () => {
    render(<FindingsTab model={modelResponse} focusItemId={null} onFocusHandled={undefined} />);
    // La cabecera cita el registro como fuente de referencia.
    expect(
      screen.getByText(new RegExp(`Riesgos formales: ${model.riskSummary.total} en el registro v${model.riskSummary.version}`))
    ).toBeInTheDocument();
    // Ningún riesgo aparece como ítem de hallazgo con su propio checkbox.
    const riskCheckbox = model.risks[0];
    expect(screen.queryByRole('checkbox', { name: new RegExp(`Incluir ${riskCheckbox.id} en escenario`) })).toBeNull();
  });
});

describe('Simulador — clasificación P0–P3 (corrección hallazgo Codex 2026-12-22)', () => {
  // Fixtures SINTÉTICAS: el registro real NO tiene P0 hoy, por lo que el caso
  // P0 se construye aquí (clon de un ítem activo real con prioridad P0) sin
  // modificar las fuentes canónicas ni el modelo commiteado.
  const templateItem = model.openItems.find((i) => i.active && i.status === 'OPEN')!;
  const syntheticItem = (id: string, priority: OpenItem['priority']): OpenItem => ({
    ...JSON.parse(JSON.stringify(templateItem)),
    id,
    title: `Fixture sintética ${id} (${priority})`,
    priority,
    status: 'OPEN',
    active: true,
    dependencies: '',
    affectedDimensions: [],
    mapComponents: [],
  });
  const PRIORITIES: Array<OpenItem['priority']> = ['P0', 'P1', 'P2', 'P3'];

  it('12. qualitativeImpact clasifica las CUATRO prioridades (P0 = Alto crítico, jamás «Bajo»)', () => {
    for (const priority of PRIORITIES) {
      const impact = qualitativeImpact(syntheticItem(`OI-9${priority.slice(1)}0`, priority));
      if (priority === 'P0') {
        // Reproduce el fallo original: P0 caía al caso por defecto P3 («Bajo»).
        expect(impact.level).toBe('Alto');
        expect(impact.critical).toBe(true);
        expect(impact.reason).toMatch(/CRÍTICA/i);
        expect(impact.reason).not.toMatch(/P3 — prioridad baja/);
      }
      if (priority === 'P1') {
        expect(impact.level).toBe('Alto');
        expect(impact.critical).toBe(false);
      }
      if (priority === 'P2') {
        expect(impact.level).toBe('Medio');
      }
      if (priority === 'P3') {
        expect(impact.level).toBe('Bajo');
      }
    }
  });

  it('13. El panel renderiza un P0 como «Alto — crítico» (fixture sintética, registro intacto)', () => {
    const before = model.openItems.length;
    const items = PRIORITIES.map((p, idx) => syntheticItem(`OI-9${idx}0`, p));
    const syntheticModel = { ...model, openItems: [...model.openItems, ...items] };
    const selected = new Set(items.map((i) => i.id));
    render(<ScenarioPanel model={syntheticModel} selectedIds={selected} onReset={vi.fn()} />);
    // P0 visible como crítico (badge diferenciado + explicación de prioridad crítica).
    expect(screen.getByText('Alto — crítico')).toBeInTheDocument();
    expect(screen.getByText(/prioridad CRÍTICA del registro/i)).toBeInTheDocument();
    // La fixture P3 conserva su clasificación correcta (Bajo) — no arrastrada por P0.
    expect(screen.getByText('Bajo')).toBeInTheDocument();
    // El modelo real NO fue mutado por la fixture sintética.
    expect(model.openItems.length).toBe(before);
    // No se afirma porcentaje de mejora para P0 (sin método documentado).
    const panel = screen.getByRole('region', { name: /Escenario hipotético/i });
    expect(within(panel).queryByText(/\+\d+%/)).toBeNull();
  });
});

describe('Mapa — solo hallazgos ACTIVOS en badges y panel (corrección hallazgo Codex 2026-12-23)', () => {
  // El enlace OI↔componente es estático (component.openItems): un OI que pasa
  // a estado inactivo (RESOLVED_PENDING_VERIFICATION, CLOSED_VERIFIED,
  // DEFERRED, ACCEPTED_RISK) sigue enlazado. Reproduce el defecto original:
  // el badge contaba TODOS los enlaces como «ítem(s) abierto(s)» y el panel
  // lateral listaba los inactivos sin comprobar item.active.
  const templateItem = model.openItems.find((i) => i.active && i.status === 'OPEN')!;
  const mkItem = (id: string, active: boolean, status: OpenItem['status']): OpenItem => ({
    ...JSON.parse(JSON.stringify(templateItem)),
    id,
    title: `Fixture mapa ${id}`,
    status,
    active,
    affectedDimensions: [],
    mapComponents: [],
  });
  const activeOI = mkItem('OI-9A0', true, 'OPEN');
  const resolvedOI = mkItem('OI-9R0', false, 'RESOLVED_PENDING_VERIFICATION');

  it('14. El badge del componente cuenta SOLO hallazgos activos (un OI resuelto NO se reporta como abierto)', () => {
    const base = model.map.components[0];
    const syntheticComponent = {
      ...JSON.parse(JSON.stringify(base)),
      id: 'exp-fixture-activos',
      title: 'Fixture Solo Activos',
      openItems: [activeOI.id, resolvedOI.id],
    };
    const syntheticModel = {
      ...model,
      openItems: [...model.openItems, activeOI, resolvedOI],
      map: { ...model.map, components: [...model.map.components, syntheticComponent] },
    };
    render(
      <MapTab
        model={{ model: syntheticModel, freshness: { staleSources: [], unverifiable: [] } }}
        onOpenFinding={vi.fn()}
      />
    );
    // Con el defecto: «2 ítem(s) abierto(s)» (contaba el OI resuelto).
    // Corregido: solo el activo → «1 ítem(s) abierto(s)».
    const card = screen.getByRole('button', { name: /Fixture Solo Activos/i });
    expect(within(card).getByText('1 ítem(s) abierto(s)')).toBeInTheDocument();
    expect(within(card).queryByText('2 ítem(s) abierto(s)')).toBeNull();
    // El modelo real NO fue mutado por la fixture.
    expect(model.map.components.find((c) => c.id === 'exp-fixture-activos')).toBeUndefined();
  });

  it('15. El panel lateral NO lista hallazgos inactivos como abiertos', () => {
    const base = model.map.components[0];
    const syntheticComponent = {
      ...JSON.parse(JSON.stringify(base)),
      id: 'exp-fixture-panel',
      title: 'Fixture Panel Activos',
      // Solo un OI RESUELTO enlazado: no hay problemas abiertos que listar.
      openItems: [resolvedOI.id],
    };
    const syntheticModel = {
      ...model,
      openItems: [...model.openItems, resolvedOI],
      map: { ...model.map, components: [...model.map.components, syntheticComponent] },
    };
    render(
      <MapTab
        model={{ model: syntheticModel, freshness: { staleSources: [], unverifiable: [] } }}
        onOpenFinding={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Fixture Panel Activos/i }));
    const panel = screen.getByRole('complementary', { name: /Detalle de/i });
    // Sin ítems abiertos vinculados: el OI resuelto NO aparece listado.
    expect(within(panel).getByText('Sin ítems abiertos vinculados.')).toBeInTheDocument();
    expect(within(panel).queryByText(resolvedOI.id)).toBeNull();
  });
});
