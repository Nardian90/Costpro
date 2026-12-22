import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import readModelJson from '../../../knowledge/control-center/readmodel.json';
import {
  ControlCenterReadModelSchema,
  type ControlCenterReadModel,
} from '@/lib/control-center/schema';
import {
  evidenceComplete,
  gateViews,
  metricDisplay,
  missionsByState,
  predictScenario,
  scenarioFromConditions,
  STATE_LABELS,
} from '@/lib/control-center/scenario';

/**
 * CENTRO DE CONTROL — Contrato del read model y lógica de simulación
 * (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001).
 *
 * Verifica:
 *   1. El artefacto versionado PASA el contrato Zod completo.
 *   2. El generador es DETERMINISTA: regenerarlo produce un JSON idéntico.
 *   3. Las cifras del read model se reconcilian con la vista ejecutiva del
 *      documento fuente (ninguna cifra suelta sin respaldo).
 *   4. Vocabulario estricto: todo estado de misión tiene etiqueta y las
 *      misiones verificadas son las únicas con evidencia completa.
 *   5. Las reglas de las 4 puertas de evidencia se cumplen en el artefacto.
 *   6. Métricas: value null → «Baseline pendiente»; con valor → valor real.
 *   7. La predicción del simulador deriva del estado de las condiciones y
 *      NUNCA afirma evidencia que no existe.
 */

const parsed = ControlCenterReadModelSchema.safeParse(readModelJson);
if (!parsed.success) {
  console.error(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'));
}
const readModel = parsed.data as ControlCenterReadModel;

describe('Centro de Control — contrato del read model', () => {
  it('1. El artefacto versionado pasa el contrato Zod completo', () => {
    expect(parsed.success).toBe(true);
    expect(readModel.schemaVersion).toBe(1);
  });

  it('2. El generador es determinista: regenerar produce un JSON idéntico', () => {
    const root = process.cwd();
    const script = path.join(root, 'scripts', 'quality', 'generate-control-center-readmodel.mjs');
    execFileSync('node', [script], { cwd: root, stdio: 'pipe' });
    // Se relee del DISCO tras regenerar: si el generador no fuera determinista,
    // el artefacto cambiaría y el objeto importado dejaría de coincidir.
    const regenerated = JSON.parse(
      readFileSync(path.join(root, 'knowledge', 'control-center', 'readmodel.json'), 'utf8')
    );
    expect(regenerated).toEqual(readModelJson);
  });

  it('3. Las cifras del read model se reconcilian con la vista ejecutiva del documento', () => {
    const { executive, items } = readModel.openItems;
    // Total de filas del registro priorizado.
    expect(items.length).toBeGreaterThanOrEqual(29);
    // Activos = ítems que no son «resuelto pendiente de verificación».
    expect(items.filter((i) => i.state !== 'RESOLVED_PENDING_VERIFICATION').length).toBe(executive.activos);
    // Conteos por prioridad casan con la vista ejecutiva.
    for (const [priority, expected] of [
      ['P0', executive.p0],
      ['P1', executive.p1],
      ['P2', executive.p2],
      ['P3', executive.p3],
    ] as const) {
      expect(items.filter((i) => i.priority === priority).length).toBe(expected);
    }
    // Cola del propietario: decisiones + acciones = total.
    expect(executive.waitingOwner.decisions + executive.waitingOwner.actions).toBe(executive.waitingOwner.total);
    expect(items.filter((i) => i.state === 'WAITING_OWNER').length).toBe(executive.waitingOwner.total);
    // Riesgos: la suma por estado es el total del registro.
    expect(Object.values(readModel.risks.byStatus).reduce((a, b) => a + b, 0)).toBe(readModel.risks.total);
    // Readiness: 5 condiciones y las 10 dimensiones de la matriz fuente.
    expect(readModel.readiness.conditions.length).toBe(5);
    expect(readModel.readiness.dimensions.length).toBe(10);
    // Mapa: exactamente 5 capas.
    expect(readModel.mapa.layers.length).toBe(5);
    expect(readModel.mapa.layers.map((l) => l.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it('4. Vocabulario estricto: etiquetas únicas y sin colapso de estados', () => {
    // Toda misión tiene un estado del vocabulario con etiqueta.
    for (const mission of readModel.roadmap.missions) {
      expect(STATE_LABELS[mission.state]).toBeTruthy();
      expect(mission.stateOriginal.length).toBeGreaterThan(0);
    }
    // Las etiquetas del vocabulario son distintas entre sí (sin colapsos).
    const labels = Object.values(STATE_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
    // El vocabulario documentado en el read model viene del ROADMAP §0.
    expect(readModel.roadmap.vocabulary.length).toBeGreaterThanOrEqual(7);
    // Existen misiones en varios estados distintos (el panel no colapsa todo en «listo»).
    const byState = missionsByState(readModel.roadmap.missions);
    expect(Object.keys(byState).length).toBeGreaterThanOrEqual(6);
    expect((byState.COMPLETADA_VERIFICADA_PROD ?? 0)).toBeGreaterThan(0);
    expect((byState.PENDIENTE ?? 0)).toBeGreaterThan(0);
  });

  it('5. Las reglas de las 4 puertas de evidencia se cumplen en el artefacto', () => {
    for (const mission of readModel.roadmap.missions) {
      const { gates } = mission;
      // Solo una misión VERIFICADA en producción puede tener las 4 puertas cubiertas.
      if (evidenceComplete(gates)) {
        expect(mission.state).toBe('COMPLETADA_VERIFICADA_PROD');
      }
      // Las misiones PENDIENTES/BLOQUEADAS no están fusionadas en main.
      if (mission.state === 'PENDIENTE' || mission.state === 'BLOQUEADA') {
        expect(gates.mergedInMain).toBe(false);
        expect(gates.verifiedInProd).toBeNull();
      }
      // Las misiones completadas en código están en main pero NO verificadas en producción.
      if (mission.state === 'COMPLETADA_EN_CODIGO') {
        expect(gates.mergedInMain).toBe(true);
        expect(gates.verifiedInProd).not.toBe(true);
      }
      // Toda misión tiene sus 4 puertas renderizables.
      expect(gateViews(gates).length).toBe(4);
    }
    // Existe al menos una misión con evidencia completa y otra sin ella.
    const complete = readModel.roadmap.missions.filter((m) => evidenceComplete(m.gates));
    expect(complete.length).toBeGreaterThan(0);
    expect(complete.length).toBeLessThan(readModel.roadmap.missions.length);
  });

  it('6. Métricas honestas: null → «Baseline pendiente»; valor → valor real', () => {
    const allMetrics = [
      ...readModel.product.scale,
      ...readModel.mapa.layers.flatMap((l) => l.metrics),
      ...readModel.quality.gates,
    ];
    expect(allMetrics.length).toBeGreaterThan(10);
    for (const metric of allMetrics) {
      const display = metricDisplay(metric);
      if (metric.value === null) {
        expect(display).toEqual({ value: 'Baseline pendiente', pending: true });
      } else {
        expect(display.pending).toBe(false);
        expect(display.value).toBe(String(metric.value));
      }
      // Toda métrica cita su fuente (reproducible).
      expect(metric.source.length).toBeGreaterThan(0);
      expect(metric.evidenceClass).toBeTruthy();
    }
    // El artefacto real contiene al menos un «Baseline pendiente» (suite completa).
    expect(allMetrics.some((m) => m.value === null)).toBe(true);
  });
});

describe('Centro de Control — simulador de solo lectura', () => {
  it('7. El escenario base refleja la fotografía actual: 0/5 condiciones', () => {
    const scenario = scenarioFromConditions(readModel.readiness.conditions);
    const prediction = predictScenario(scenario, readModel);
    expect(prediction.met).toBe(0);
    expect(prediction.total).toBe(5);
    expect(prediction.closedItems).toEqual([]);
    expect(prediction.verdict).toContain('READY WITH CONDITIONS');
    expect(prediction.verdict).toContain('5 condiciones abiertas');
    // El descargo de honestidad siempre está presente.
    expect(prediction.disclaimer).toMatch(/solo lectura/i);
    expect(prediction.disclaimer).toMatch(/no constituye evidencia/i);
  });

  it('8. La predicción deriva del estado de las condiciones (sin adivinar)', () => {
    // Solo la condición 2 (migraciones §11g).
    const onlyMigrations = predictScenario(
      { ciOperativo: false, migracionesAplicadas: true, decisionesAcl: false, credencialesRotadas: false, cicloDiarioVerde: false },
      readModel
    );
    expect(onlyMigrations.met).toBe(1);
    expect(onlyMigrations.closedItems).toEqual(['OI-002']);

    // Todas las condiciones.
    const all = predictScenario(
      { ciOperativo: true, migracionesAplicadas: true, decisionesAcl: true, credencialesRotadas: true, cicloDiarioVerde: true },
      readModel
    );
    expect(all.met).toBe(5);
    expect(all.verdict).toMatch(/^READY \(previsto/);
    expect(all.verdict).toMatch(/requiere verificación/i);
    expect(all.closedItems).toContain('OI-001');
    expect(all.closedItems).toContain('OI-007');
    expect(all.closedItems).toContain('OI-027');

    // La predicción nunca marca las puertas de evidencia: solo las condiciones.
    expect(all.disclaimer).toMatch(/4 puertas/i);
  });
});
