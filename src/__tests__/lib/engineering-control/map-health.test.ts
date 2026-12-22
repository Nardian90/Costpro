import { describe, it, expect } from 'vitest';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Corrección hallazgo Codex
 * (2026-12-22): precedencia de P0 en computeComponentHealth.
 *
 * CONTRATO VINCULANTE (reproduce el fallo original como regresión):
 *   1. Un componente con un hallazgo P0 activo refleja la MÁXIMA atención
 *      ('unresolved'), aunque su base fuera 'verified'.
 *   2. P0 prevalece sobre P1 y P2: un componente con P0 + P2 jamás aparece
 *      como «Atención» (el bug original evaluaba P1/P2 antes que P0).
 *   3. Los estados bloqueados conservan su semántica: BLOCKED → 'unresolved'
 *      sin importar las prioridades (una prioridad no «recupera» salud).
 *   4. Sin hallazgos (o solo inactivos) se conserva el estado base documentado.
 *
 * Fixtures SINTÉTICAS: el registro real no tiene P0 hoy, por lo que los casos
 * P0 se construyen aquí sin tocar las fuentes canónicas (que quedan intactas
 * para el --check del generador).
 */

import { computeComponentHealth } from '@/lib/engineering-control/map-model';
import type { ComponentSeed } from '@/lib/engineering-control/map-model';
import type { OpenItem } from '@/lib/engineering-control/schema';

function makeItem(overrides: Partial<OpenItem> & Pick<OpenItem, 'id' | 'priority' | 'status'>): OpenItem {
  return {
    id: overrides.id,
    title: `Fixture sintética ${overrides.id}`,
    type: 'TEST / fixture',
    priority: overrides.priority,
    status: overrides.status,
    domainRaw: 'Calidad y pruebas',
    category: 'quality_testing',
    impact: '—',
    nextAction: '—',
    dependencies: '',
    evidence: '',
    acceptanceCriteria: '',
    referencedRisks: [],
    affectedDimensions: [],
    mapComponents: [],
    active: true,
    source: { doc: 'docs/governance/OPEN-ITEMS.md', section: 'fixture sintética de test (no canónica)' },
    ...overrides,
  };
}

function makeSeed(overrides: Partial<ComponentSeed> = {}): ComponentSeed {
  return {
    id: 'comp-fixture',
    layer: 'api',
    domain: 'Fixture',
    title: 'Componente de prueba',
    description: 'Fixture sintética para tests de precedencia P0 — no modifica fuentes canónicas.',
    baseHealth: 'verified',
    source: { doc: 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DOMAIN-MATRIX.md', section: 'fixture sintética' },
    ...overrides,
  };
}

describe('computeComponentHealth — precedencia de P0 (regresión hallazgo Codex)', () => {
  it('1. Solo P0 activo → máxima atención (unresolved), degradando incluso una base verified', () => {
    const seed = makeSeed({ baseHealth: 'verified' });
    const health = computeComponentHealth(seed, [
      makeItem({ id: 'OI-900', priority: 'P0', status: 'OPEN' }),
    ]);
    // El fallo original: P0 caía tras la rama P1/P2 y el componente quedaba en
    // un estado menor. Ahora debe ser el estado de máxima atención del enum.
    expect(health).toBe('unresolved');
  });

  it('2. P0 + P2 → P0 prevalece: NO aparece (únicamente) como «attention»', () => {
    const seed = makeSeed({ baseHealth: 'verified' });
    const health = computeComponentHealth(seed, [
      makeItem({ id: 'OI-901', priority: 'P0', status: 'OPEN' }),
      makeItem({ id: 'OI-902', priority: 'P2', status: 'IN_PROGRESS' }),
    ]);
    // Regresión exacta del fallo: antes devolvía 'attention' (P1/P2 evaluado
    // antes que P0) e infravaloraba el hallazgo crítico.
    expect(health).toBe('unresolved');
    expect(health).not.toBe('attention');
  });

  it('3. Solo P1 → atención (degradación media, semántica conservada)', () => {
    const seed = makeSeed({ baseHealth: 'verified' });
    const health = computeComponentHealth(seed, [
      makeItem({ id: 'OI-903', priority: 'P1', status: 'OPEN' }),
    ]);
    expect(health).toBe('attention');
  });

  it('4. Solo P2 → atención (degradación media, semántica conservada)', () => {
    const seed = makeSeed({ baseHealth: 'verified' });
    const health = computeComponentHealth(seed, [
      makeItem({ id: 'OI-904', priority: 'P2', status: 'OPEN' }),
    ]);
    expect(health).toBe('attention');
  });

  it('5. Componente bloqueado con P0 → semántica BLOCKED conservada (unresolved)', () => {
    const seed = makeSeed({ baseHealth: 'verified' });
    const health = computeComponentHealth(seed, [
      makeItem({ id: 'OI-905', priority: 'P0', status: 'OPEN' }),
      makeItem({ id: 'OI-906', priority: 'P3', status: 'BLOCKED' }),
    ]);
    // El bloqueo es un estado de máxima atención por sí mismo: ninguna
    // combinación de prioridades lo convierte en estado saludable.
    expect(health).toBe('unresolved');
  });

  it('6. Componente sin hallazgos → estado base documentado (sin inventar degradaciones)', () => {
    expect(computeComponentHealth(makeSeed({ baseHealth: 'verified' }), [])).toBe('verified');
    expect(computeComponentHealth(makeSeed({ baseHealth: 'partially_verified' }), [])).toBe('partially_verified');
    expect(computeComponentHealth(makeSeed({ baseHealth: 'not_assessed' }), [])).toBe('not_assessed');
  });

  it('7. Hallazgos resueltos/inactivos no degradan (solo los activos cuentan)', () => {
    const seed = makeSeed({ baseHealth: 'verified' });
    const health = computeComponentHealth(seed, [
      // P0 pero NO activo (resuelto verificado): no debe degradar.
      makeItem({ id: 'OI-907', priority: 'P0', status: 'CLOSED_VERIFIED', active: false }),
    ]);
    expect(health).toBe('verified');
  });
});
