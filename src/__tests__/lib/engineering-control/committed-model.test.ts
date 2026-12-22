import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Invariantes del modelo commiteado.
 *
 * El artefacto src/generated/engineering-control-model.json se valida contra
 * el esquema Zod y se comprueban invariantes INTERNOS (autoconsistencia), no
 * la frescura frente a las fuentes — esa la exige `--check` en CI.
 */

import { EngineeringControlModelSchema } from '@/lib/engineering-control/schema';

const MODEL_PATH = path.join(process.cwd(), 'src/generated/engineering-control-model.json');

function loadCommittedModel() {
  const raw = fs.readFileSync(MODEL_PATH, 'utf8');
  const parsed = EngineeringControlModelSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(`Modelo commiteado no valida el esquema: ${parsed.error.issues[0]?.path.join('.')}`);
  }
  return parsed.data;
}

describe('Modelo commiteado — autoconsistencia', () => {
  it('1. Valida el esquema Zod completo (contrato de la API)', () => {
    const model = loadCommittedModel();
    expect(model.meta.generatorVersion).toBeGreaterThan(0);
  });

  it('2. La vista ejecutiva coincide con los ítems parseados', () => {
    const model = loadCommittedModel();
    const active = model.openItems.filter((i) => i.active);
    expect(model.executive.totalActive).toBe(active.length);
    expect(model.executive.p1).toBe(active.filter((i) => i.priority === 'P1').length);
    expect(model.executive.p2).toBe(active.filter((i) => i.priority === 'P2').length);
    expect(model.executive.p3).toBe(active.filter((i) => i.priority === 'P3').length);
    expect(model.executive.waitingOwner).toBe(
      model.openItems.filter((i) => i.status === 'WAITING_OWNER').length
    );
  });

  it('3. Toda referencia cruzada OI ↔ componente existe (sin enlaces rotos)', () => {
    const model = loadCommittedModel();
    const componentIds = new Set(model.map.components.map((c) => c.id));
    for (const item of model.openItems) {
      for (const componentId of item.mapComponents) {
        expect(componentIds.has(componentId)).toBe(true);
      }
    }
    for (const component of model.map.components) {
      for (const itemId of component.openItems) {
        expect(model.openItems.some((i) => i.id === itemId)).toBe(true);
      }
    }
  });

  it('4. Las aristas solo conectan componentes existentes y están referenciadas', () => {
    const model = loadCommittedModel();
    const componentIds = new Set(model.map.components.map((c) => c.id));
    for (const edge of model.map.edges) {
      expect(componentIds.has(edge.from)).toBe(true);
      expect(componentIds.has(edge.to)).toBe(true);
      expect(edge.source.doc).toBeTruthy();
    }
  });

  it('5. Procedencia completa: SHA, fecha, hashes de fuentes, secretos verificados', () => {
    const model = loadCommittedModel();
    expect(model.meta.sourceCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(model.meta.generatedAt).toBeTruthy();
    expect(model.meta.secretScan.passed).toBe(true);
    expect(model.meta.sources.length).toBeGreaterThanOrEqual(10);
    for (const source of model.meta.sources) {
      expect(source.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('5b. Clasificación de proyección del artefacto commiteado (hallazgo Codex 2026-12-23): 4 solo-hash, 7 derivadas', () => {
    const model = loadCommittedModel();
    const hashOnly = model.meta.sources.filter((s) => s.projection === 'hashOnly').map((s) => s.path).sort();
    expect(hashOnly).toEqual(
      [
        'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DATA-ACCESS-MAP.md',
        'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DOMAIN-MATRIX.md',
        'docs/governance/PRODUCT-STATUS.md',
        'docs/governance/QUALITY-BASELINE.md',
      ].sort()
    );
    // El resto (7) se declaran derivadas del texto y parseadas.
    expect(model.meta.sources.filter((s) => s.projection === 'derived')).toHaveLength(7);
    for (const source of model.meta.sources) {
      expect(source.parsedOk).toBe(source.projection === 'derived');
    }
  });

  it('6. El historial de misiones solo usa métricas con fuente citada', () => {
    const model = loadCommittedModel();
    for (const entry of model.missionHistory) {
      expect(entry.source.doc).toBeTruthy();
      for (const metric of entry.metrics) {
        expect(metric.source.doc).toBeTruthy();
        // Los valores «Baseline pendiente» no se comparan como numéricos.
        if (metric.before === 'Baseline pendiente') expect(metric.comparable).toBe(false);
      }
    }
  });

  it('7. Estados del roadmap dentro del vocabulario canónico', () => {
    const model = loadCommittedModel();
    const validStates = new Set([
      'COMPLETADA_VERIFICADA_PRODUCCION',
      'COMPLETADA_EN_CODIGO',
      'FUSIONADA_EN_MAIN',
      'PARCIAL',
      'EN_CURSO',
      'PENDIENTE',
      'BLOQUEADA',
      'DEUDA_HISTORICA_ACEPTADA',
      'NO_DETERMINADO',
    ]);
    for (const mission of model.missions) {
      expect(validStates.has(mission.state)).toBe(true);
      expect(mission.stateRaw).toBeTruthy();
    }
  });
});
