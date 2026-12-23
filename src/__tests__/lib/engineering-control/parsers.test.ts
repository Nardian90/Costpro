import { describe, it, expect } from 'vitest';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Tests de parsing canónico.
 *
 * Contrato verificado:
 *   1. OPEN-ITEMS: conteos correctos (activos, prioridades, estados), estados
 *      normalizados por prefijo, categorías por tokens y fail-closed ante
 *      dominios/estados desconocidos.
 *   2. PRODUCT-READINESS: matriz por dimensión con estado y expansión de
 *      rangos OI-xxx–OI-yyy.
 *   3. ROADMAP: vocabulario §0, panel §2 con mapeo de estados EXACTO y la
 *      distinción vinculante fusión vs producción.
 *   4. viewRegistry: inventario extraído. Fotografía de gobernanza.
 */

import {
  computeExecutive,
  expandOpenItemRefs,
  normalizeCategory,
  normalizeItemPriority,
  normalizeItemStatus,
  parseOpenItems,
  parseReadinessDimensions,
  parseRoadmap,
  parseViewRegistry,
  parseGovernanceSnapshot,
} from '@/lib/engineering-control/parsers';

const OPEN_ITEMS_FIXTURE = `# OPEN-ITEMS — Registro central

> Fotografía: 2026-12-22 · SHA \`abcdef123\`

## 1. Vista ejecutiva

| Indicador | Valor |
|---|---|
| **Elementos activos** | **6** |
| P0 — Crítica | **0** |
| P1 — Alta | **1** |
| P2 — Media | **2** |
| P3 — Baja | **3** |
| Bloqueados (BLOCKED) | 1 |
| Pendientes del propietario (WAITING_OWNER) | **3** |
| Resueltos pendientes de verificación | 1 |

## 2. Tabla priorizada

| Prioridad | ID | Problema | Dominio | Estado | Impacto | Próxima acción |
|---|---|---|---|---|---|---|
| P1 | [OI-001](#oi-001) | CI roto (R-38) | OPS | WAITING_OWNER | Sin CI | Revisar billing |
| P2 | [OI-002](#oi-002) | Migraciones sin aplicar (R-23) | BD | WAITING_OWNER (ventana) | Divergencia | Ventana §11g |
| P3 | [OI-003](#oi-003) | Lint warnings | CALIDAD | OPEN | Ruido | Presupuesto |
| P3 | [OI-004](#oi-004) | Resuelto sin verificar | DOC | RESOLVED_PENDING_VERIFICATION | Doc vieja | Verificar PR |
| P2 | [OI-005](#oi-005) | Trigger DELETE no-op | BUG (BD) | BLOCKED | Integridad | Migración |
| P3 | [OI-006](#oi-006) | UX pendientes | UX | OPEN | Experiencia | Pilotos |
| P3 | [OI-007](#oi-007) | Claves IA rota (R-35) | SEGURIDAD/PRODUCTO | WAITING_OWNER | 503 | Decisión ACL |

## 3. Fichas de detalle

### OI-001 · GitHub Actions en fallo de arranque total — cuota/cuenta (R-38)

| Campo | Valor |
|---|---|
| Tipo | OPS / BLOCKER externo |
| Estado | WAITING_OWNER |
| Dominio | CI / Infraestructura |
| Impacto | Ningún merge puede verificar CI |
| Evidencia | Registro v2.36 (riesgo R-38, clase HUMAN) |
| Criterios de aceptación | CI + Test Coverage en SUCCESS sobre main |
| Dependencias | Ninguna técnica |
| Próxima acción | Propietario: revisar billing |

### OI-005 · Trigger no-op

| Campo | Valor |
|---|---|
| Tipo | BUG / BD |
| Estado | BLOCKED |
| Dominio | Base de datos |
| Impacto | Borrados «exitosos» sin efecto |
| Evidencia | F6d |
| Criterios de aceptación | DELETE real tras migración |
| Dependencias | OI-002 (ventana §11g) |
| Próxima acción | Migración de trigger |

## 4. Deuda aceptada (referencia)

## 5. Historial
`;

describe('OPEN-ITEMS — parsing', () => {
  it('1. Extrae los ítems de la tabla §2 con conteos verificados contra §1', () => {
    const parsed = parseOpenItems(OPEN_ITEMS_FIXTURE);
    expect(parsed.items).toHaveLength(7);
    expect(parsed.executive.totalActive).toBe(6);
    // Activo = OPEN · IN_PROGRESS · BLOCKED · WAITING_OWNER.
    expect(parsed.items.filter((i) => i.active)).toHaveLength(6);
  });

  it('2. Normaliza estados por PREFIJO (WAITING_OWNER (ventana) → WAITING_OWNER)', () => {
    const parsed = parseOpenItems(OPEN_ITEMS_FIXTURE);
    const oi2 = parsed.items.find((i) => i.id === 'OI-002');
    expect(oi2?.status).toBe('WAITING_OWNER');
    expect(oi2?.active).toBe(true);
  });

  it('3. RESOLVED_PENDING_VERIFICATION no es activo y conserva prioridad cruda', () => {
    const parsed = parseOpenItems(OPEN_ITEMS_FIXTURE);
    const oi4 = parsed.items.find((i) => i.id === 'OI-004');
    expect(oi4?.status).toBe('RESOLVED_PENDING_VERIFICATION');
    expect(oi4?.active).toBe(false);
    expect(oi4?.priority).toBe('P3');
  });

  it('4. Categorías normalizadas por tokens (BUG (BD)→data, UX→ui_ux, SEGURIDAD/PRODUCTO→security)', () => {
    expect(normalizeCategory('BUG (BD)')).toBe('data_database');
    expect(normalizeCategory('UX')).toBe('ui_ux');
    expect(normalizeCategory('SEGURIDAD/PRODUCTO')).toBe('security');
    expect(normalizeCategory('PRODUCTO/SEGURIDAD')).toBe('security');
    expect(normalizeCategory('PRODUCTO/ARCH')).toBe('architecture');
    expect(normalizeCategory('OPS')).toBe('platform_operations');
    expect(normalizeCategory('ARCH/CALIDAD')).toBe('architecture');
    expect(normalizeCategory('DEUDA')).toBe('architecture');
    expect(normalizeCategory('DOC')).toBe('documentation');
  });

  it('5. Fail-closed: dominio desconocido lanza (nunca se adivina categoría)', () => {
    expect(() => normalizeCategory('MARKETING')).toThrow(/sin categoría/);
    expect(() => normalizeCategory('PRODUCTO/INVENTARIO')).toThrow(/sin categoría/);
  });

  it('6. Fail-closed: estado/prioridad desconocidos lanzan; «—» → SIN_PRIORIDAD', () => {
    expect(() => normalizeItemStatus('MISTERIOSO')).toThrow(/estado desconocido/);
    expect(() => normalizeItemPriority('P9')).toThrow(/prioridad desconocida/);
    expect(normalizeItemPriority('—')).toBe('SIN_PRIORIDAD');
  });

  it('7. Extrae riesgos referenciados (R-xx) del problema y la evidencia', () => {
    const parsed = parseOpenItems(OPEN_ITEMS_FIXTURE);
    const oi1 = parsed.items.find((i) => i.id === 'OI-001');
    expect(oi1?.referencedRisks).toContain('R-38');
  });

  it('8. Las dependencias citan otros ítems (OI-005 → OI-002)', () => {
    const parsed = parseOpenItems(OPEN_ITEMS_FIXTURE);
    const oi5 = parsed.items.find((i) => i.id === 'OI-005');
    expect(oi5?.dependencies).toContain('OI-002');
  });

  it('9. computeExecutive coincide con la vista ejecutiva parseada', () => {
    const parsed = parseOpenItems(OPEN_ITEMS_FIXTURE);
    expect(computeExecutive(parsed.items)).toEqual(parsed.executive);
  });

  it('10. Fail-closed: ficha §3 ausente en la tabla §2 rompe la generación', () => {
    const withoutRow = OPEN_ITEMS_FIXTURE.replace(
      '| P1 | [OI-001](#oi-001) | CI roto (R-38) | OPS | WAITING_OWNER | Sin CI | Revisar billing |\n',
      ''
    );
    expect(() => parseOpenItems(withoutRow)).toThrow(/no aparece en la tabla §2|declara/);
  });

  it('11. Fail-closed: §1 desalineado con §2 aborta (no se genera modelo a medias)', () => {
    const mismatched = OPEN_ITEMS_FIXTURE.replace(
      '| **Elementos activos** | **6** |',
      '| **Elementos activos** | **99** |'
    );
    expect(() => parseOpenItems(mismatched)).toThrow(/declara totalActive=99/);
  });
});

describe('PRODUCT-READINESS — dimensiones', () => {
  const READINESS_FIXTURE = `# PRODUCT-READINESS

## 1. Alcance

## 2. Matriz de evaluación por dimensión

| # | Dimensión | Criterio | Estado | Brecha | Ítem OPEN |
|---|---|---|---|---|---|
| A | Producto | dominios | **PARTIALLY_VERIFIED** | Claves IA | OI-007 |
| B | Arquitectura | puertas | **VERIFIED** (lo listado) | F8 | OI-001–OI-003, OI-005 |

## 3. Justificaciones
`;

  it('12. Parsea la matriz con estado y brecha; expande rangos OI-001–OI-003', () => {
    const dims = parseReadinessDimensions(READINESS_FIXTURE);
    expect(dims).toHaveLength(2);
    expect(dims[0]).toMatchObject({ key: 'A', state: 'PARTIALLY_VERIFIED' });
    expect(dims[1]).toMatchObject({ key: 'B', state: 'VERIFIED' });
    expect(dims[1].openItems).toEqual(['OI-001', 'OI-002', 'OI-003', 'OI-005']);
    expect(expandOpenItemRefs('OI-001–OI-003 y OI-005')).toEqual(['OI-001', 'OI-002', 'OI-003', 'OI-005']);
  });

  it('13. Fail-closed: estado desconocido lanza', () => {
    const bad = READINESS_FIXTURE.replace('**PARTIALLY_VERIFIED**', '**MÁGICA**');
    expect(() => parseReadinessDimensions(bad)).toThrow(/estado desconocido/);
  });
});

describe('ROADMAP — panel y vocabulario', () => {
  const ROADMAP_FIXTURE = `# ROADMAP

## 0. Cómo leer este roadmap

| Estado | Significado |
|---|---|
| **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | Merge + aplicación §11g con sondas |
| **COMPLETADA EN CÓDIGO; PENDIENTE DE PRODUCCIÓN** | Fusionado sin aplicar |
| **EN CURSO** | Trabajo activo |
| **PENDIENTE** | Sin empezar |
| **BLOQUEADA POR DECISIÓN DEL PROPIETARIO** | Requiere decisión |

## 1. Resumen

## 2. Panel de estado maestro

| Área | Misión | Estado actual | Evidencia | Trabajo restante | Prioridad |
|---|---|---|---|---|---|
| Seguridad | ARCH-SEC-F1 — BOLA | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | PR #1816 merge cfe4e3db5 | — | — |
| Gateways | ARCH-GW-F7 — finanzas | **FUSIONADA EN MAIN** (merge PR #1897) | PR #1897 | CI no ejecutable (R-38) | P3 |
| Mantenibilidad | ARCH-MNT-F12 — código muerto | **PENDIENTE** (deuda medida) | B-4 §4 | Lotes | P3 |
| UX | Piloto responsive (#1834) | **COMPLETADA** (merge 552a36c92) | PR #1834 | — | — |
| Riesgos | Ciclo diario | **EN CURSO** (permanente) | v2.36 | Continuidad | continuo |

## 3. Detalle por líneas

## 6. Próximas 5 misiones priorizadas

### M2 — ADNEGOCIO-TEST-M2-001 · Ampliación del CHECK — **EJECUTADA (2026-12-16)**
1. **Objetivo:** ampliar el CHECK de la fila 104.
4. **Resultado:** APLICADA Y VERIFICADA — §11g, fila 115, POST 19/19.
5. **Pruebas:** batería 15/15.

### M4 — ADNEGOCIO-TEST-M4-001 · R-21 LOTE 2
1. **Objetivo:** completar primitiva de autoría.
8. **Autorización requerida:** §11g para la migración.
`;

  it('14. Vocabulario §0 preservado textualmente', () => {
    const { vocabulary } = parseRoadmap(ROADMAP_FIXTURE);
    expect(vocabulary).toHaveLength(5);
    expect(vocabulary[0].label).toBe('COMPLETADA Y VERIFICADA EN PRODUCCIÓN');
    expect(vocabulary[0].meaning).toContain('Merge');
  });

  it('15. Estados EXACTOS: fusión ≠ producción; «COMPLETADA» a secas → en código', () => {
    const { missions } = parseRoadmap(ROADMAP_FIXTURE);
    const f7 = missions.find((m) => m.id === 'ARCH-GW-F7');
    expect(f7?.state).toBe('FUSIONADA_EN_MAIN');
    const f1 = missions.find((m) => m.id === 'ARCH-SEC-F1');
    expect(f1?.state).toBe('COMPLETADA_VERIFICADA_PRODUCCION');
    const ux = missions.find((m) => m.title.includes('Piloto responsive'));
    expect(ux?.state).toBe('COMPLETADA_EN_CODIGO');
    const f12 = missions.find((m) => m.id === 'ARCH-MNT-F12');
    expect(f12?.state).toBe('PENDIENTE');
    const ciclo = missions.find((m) => m.title.includes('Ciclo diario'));
    expect(ciclo?.state).toBe('EN_CURSO');
  });

  it('16. Fichas §6: EJECUTADA con §11g en Resultado → verificada en producción', () => {
    const { missions } = parseRoadmap(ROADMAP_FIXTURE);
    const m2 = missions.find((m) => m.id === 'ADNEGOCIO-TEST-M2-001');
    expect(m2?.state).toBe('COMPLETADA_VERIFICADA_PRODUCCION');
  });

  it('17. Fichas §6: autorización requerida del propietario → BLOQUEADA', () => {
    const { missions } = parseRoadmap(ROADMAP_FIXTURE);
    const m4 = missions.find((m) => m.id === 'ADNEGOCIO-TEST-M4-001');
    expect(m4?.state).toBe('BLOQUEADA');
  });
});

describe('viewRegistry — inventario', () => {
  it('18. Extrae vistas con id, ruta, descripción y acciones', () => {
    const registry = parseViewRegistry(`
export const VIEW_REGISTRY = [
  {
    id: "pos",
    route: "/?view=pos",
    description: "Punto de Venta.",
    actions: ["process_sale", "scan_product"]
  },
  {
    id: "health",
    route: "/?view=health",
    description: "Centro de control.",
    actions: ["check_status"]
  }
];
`);
    expect(registry).toHaveLength(2);
    expect(registry[0]).toMatchObject({
      id: 'pos',
      route: '/?view=pos',
      description: 'Punto de Venta.',
      actions: ['process_sale', 'scan_product'],
    });
  });
});

describe('Fotografía de gobernanza', () => {
  it('19. Extrae fecha y SHA de la fotografía del README', () => {
    const snap = parseGovernanceSnapshot(
      '# Centro de Control\n\n> Fotografía de referencia: **2026-12-22** · SHA `d982c8ce0` (`origin/main`).'
    );
    expect(snap).toEqual({ date: '2026-12-22', sha: 'd982c8ce0' });
  });

  it('20. Fail-closed: sin fotografía lanza', () => {
    expect(() => parseGovernanceSnapshot('# Centro sin foto')).toThrow(/Fotografía de referencia/);
  });
});
