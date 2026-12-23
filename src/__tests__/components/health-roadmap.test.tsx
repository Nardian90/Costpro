import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';
import fs from 'fs';
import path from 'path';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Tablero Roadmap.
 *
 * Contrato verificado (AC-09/AC-10):
 *   1. Columnas por estado canónico del ROADMAP con el vocabulario §0.
 *   2. Distingue trabajo activo (EN CURSO) de pendiente/bloqueado.
 *   3. Un PR abierto/merge SIN verificación de producción NUNCA se muestra
 *      como verificado: «fusionada en main» es su propio estado.
 *   4. La fotografía del snapshot se muestra con SHA y fecha; sin conector
 *      GitHub el tablero declara que no hay sincronización en vivo.
 *   5. Histórico antes/después solo con medición comparable; «Baseline
 *      pendiente» para lo no comparable (AC-11).
 */

import { RoadmapTab } from '@/components/views/health/tabs/RoadmapTab';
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

/** Título de sección que usa RoadmapTab para cada estado canónico. */
function groupLabel(state: string): string {
  const labels: Record<string, string> = {
    EN_CURSO: 'En curso',
    PENDIENTE: 'Pendiente',
    BLOQUEADA: 'Bloqueada',
    PARCIAL: 'Parcial',
    FUSIONADA_EN_MAIN: 'Fusionada en main',
    COMPLETADA_EN_CODIGO: 'Completada en código',
    COMPLETADA_VERIFICADA_PRODUCCION: 'Completada y verificada en producción',
    DEUDA_HISTORICA_ACEPTADA: 'Deuda histórica aceptada',
    NO_DETERMINADO: 'Estado no determinado',
  };
  return labels[state] ?? state;
}

describe('Roadmap — tablero canónico', () => {
  it('1. Muestra los grupos de estado del vocabulario del ROADMAP con sus misiones', () => {
    render(<RoadmapTab model={modelResponse} onOpenFinding={vi.fn()} />);
    // Los grupos presentes en los datos tienen su sección con el conteo visible.
    const expectedGroups = new Set(model.missions.map((m) => m.state));
    expect(expectedGroups.size).toBeGreaterThanOrEqual(5);
    for (const group of expectedGroups) {
      const section = screen.getAllByRole('region', { name: /Misiones:/i }).find((el) =>
        el.getAttribute('aria-label')?.toLowerCase().includes(groupLabel(group).toLowerCase())
      );
      expect(section, `falta sección para ${group}`).toBeTruthy();
    }
    // El vocabulario §0 está desplegable y textual (también da nombre a las secciones).
    fireEvent.click(screen.getByText(/Vocabulario de estados del roadmap/i));
    expect(screen.getAllByText(/COMPLETADA Y VERIFICADA EN PRODUCCIÓN/i).length).toBeGreaterThanOrEqual(2);
  });

  it('2. «Fusionada en main» y «completada en código» NO se muestran como verificadas en producción', () => {
    render(<RoadmapTab model={modelResponse} onOpenFinding={vi.fn()} />);
    const mergedSection = screen.getByRole('region', {
      name: /Misiones: Fusionada en main/i,
    });
    expect(within(mergedSection).queryByText(/COMPLETADA VERIFICADA/i)).toBeNull();
    const codeSection = screen.getByRole('region', {
      name: /Misiones: Completada en código/i,
    });
    expect(within(codeSection).queryByText(/Rocket/i)).toBeNull();
  });

  it('3. Distingue trabajo activo (EN CURSO) de pendiente y bloqueado', () => {
    render(<RoadmapTab model={modelResponse} onOpenFinding={vi.fn()} />);
    const activeSection = screen.getByRole('region', { name: /Misiones: En curso/i });
    expect(within(activeSection).getByText(/Ciclo diario/i)).toBeInTheDocument();
    const pendingSection = screen.getByRole('region', { name: /Misiones: Pendiente/i });
    expect(model.missions.filter((m) => m.state === 'PENDIENTE').length).toBeGreaterThan(0);
    expect(pendingSection).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /Misiones: Bloqueada/i })).toBeInTheDocument();
  });

  it('4. Fotografía con SHA y fecha + declaración de NO sincronización en vivo', () => {
    render(<RoadmapTab model={modelResponse} onOpenFinding={vi.fn()} />);
    expect(screen.getAllByText(new RegExp(model.snapshot.sha.slice(0, 10))).length).toBeGreaterThan(0);
    expect(screen.getByText(/Sin sincronización en vivo con GitHub/i)).toBeInTheDocument();
    // El aviso declara que un PR abierto no aparece como fusionado.
    expect(screen.getByText(/no aparece aquí como fusionado ni verificado/i)).toBeInTheDocument();
  });

  it('5. El histórico antes/después solo compara mediciones del mismo método', () => {
    render(<RoadmapTab model={modelResponse} onOpenFinding={vi.fn()} />);
    const comparable = model.missionHistory.flatMap((entry) =>
      entry.metrics.filter((metric) => metric.comparable && typeof metric.before === 'number')
    );
    expect(comparable.length).toBeGreaterThan(0);
    // Las métricas no comparables declaran baseline pendiente.
    const notComparable = model.missionHistory.flatMap((entry) =>
      entry.metrics.filter((metric) => !metric.comparable)
    );
    if (notComparable.length > 0) {
      expect(screen.getAllByText(/Baseline pendiente \(no comparable\)/i).length).toBe(notComparable.length);
    }
    // Cada misión del histórico cita PR y fecha.
    expect(screen.getAllByText(/Pruebas:/i).length).toBe(model.missionHistory.length);
  });

  it('6. Navegación misión → hallazgo (OI referenciado)', () => {
    const onOpenFinding = vi.fn();
    render(<RoadmapTab model={modelResponse} onOpenFinding={onOpenFinding} />);
    const withRefs = model.missions.find((m) => m.relatedOpenItems.length > 0);
    expect(withRefs).toBeTruthy();
    const buttons = screen.getAllByRole('button', { name: new RegExp(`^${withRefs!.relatedOpenItems[0]}$`) });
    fireEvent.click(buttons[0]);
    expect(onOpenFinding).toHaveBeenCalledWith(withRefs!.relatedOpenItems[0]);
  });

  it('7. Ningún estado de misión usa vocabulario fuera del canónico §0', () => {
    render(<RoadmapTab model={modelResponse} onOpenFinding={vi.fn()} />);
    const allowed = [
      'En curso',
      'Pendiente',
      'Bloqueada',
      'Parcial',
      'Fusionada en main',
      'Completada en código',
      'Completada y verificada en producción',
      'Deuda histórica aceptada',
    ];
    // Los títulos de sección del tablero deben ser del vocabulario permitido.
    const sections = screen.getAllByRole('region', { name: /Misiones:/i });
    expect(sections.length).toBeGreaterThan(3);
    for (const section of sections) {
      const name = section.getAttribute('aria-label') ?? '';
      expect(
        allowed.some((term) => name.includes(term)),
        `Sección fuera de vocabulario: ${name}`
      ).toBe(true);
    }
  });
});
