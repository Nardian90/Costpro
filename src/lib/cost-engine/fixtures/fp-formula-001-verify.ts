/**
 * FP-FORMULA-001 — verificación de la corrección del motor de cálculo.
 * Ejecuta calculateFicha con una ficha mínima y comprueba los criterios de
 * aceptación de la misión (=10+20 → 30, =10*20 → 200, =(10+20)*2 → 60,
 * referencias entre celdas, literales intactos, multi-dot refs auto-wrap).
 *
 * Uso: bun src/lib/cost-engine/fixtures/fp-formula-001-verify.ts
 */
import { calculateFicha } from '../index';
import type { FichaJSON } from '../types';

function makeFicha(rowOverrides: Record<string, string>): FichaJSON {
  const rows = [
    { id: '1', parentId: undefined, classification: '1', type: 'COST', label: 'GASTO MATERIAL', formaCalculo: 'FIJO', valorHistorico: 100 },
    { id: '2', parentId: undefined, classification: '2', type: 'COST', label: 'GASTO TRABAJO', formaCalculo: 'FIJO', valorHistorico: 50 },
    { id: '1.1.1', parentId: undefined, classification: '1.1.1', type: 'COST', label: 'HOJA', formaCalculo: 'FIJO', valorHistorico: 7 },
    { id: '1.1', parentId: undefined, classification: '1.1', type: 'COST', label: 'SUB', formaCalculo: 'FIJO', valorHistorico: 2 },
    { id: 'T', parentId: undefined, classification: 'T', type: 'TOTAL', label: 'TARGET', formaCalculo: 'FORMULA', valorHistorico: 0 },
  ];
  for (const r of rows) {
    if (rowOverrides[r.id]) (r as Record<string, unknown>).totalFormula = rowOverrides[r.id];
  }
  return {
    meta: {
      id: 'verify', name: 'FP-FORMULA-001', decimals: 2,
      settings: { allowFormulas: true },
    } as unknown as FichaJSON['meta'],
    rows: rows as FichaJSON['rows'],
    anexos: [],
  };
}

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}: got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
}

// Criterios de aceptación 1-3: aritmética pura
check('=10+20 → 30', calculateFicha(makeFicha({ T: '=10+20' })).rows.find(r => r.id === 'T')!.total, 30);
check('=10*20 → 200', calculateFicha(makeFicha({ T: '=10*20' })).rows.find(r => r.id === 'T')!.total, 200);
check('=(10+20)*2 → 60', calculateFicha(makeFicha({ T: '=(10+20)*2' })).rows.find(r => r.id === 'T')!.total, 60);

// Referencias explícitas entre celdas
check("=ref('1')+ref('2') → 150", calculateFicha(makeFicha({ T: "=ref('1')+ref('2')" })).rows.find(r => r.id === 'T')!.total, 150);
check("=vh('1')*2 → 200", calculateFicha(makeFicha({ T: "=vh('1')*2" })).rows.find(r => r.id === 'T')!.total, 200);
check('=SUMA(hijos) — sin hijos → 0', calculateFicha(makeFicha({ T: '=SUMA(hijos)' })).rows.find(r => r.id === 'T')!.total, 0);

// Literales decimales intactos (antes "1.1" se convertía en ref y corrompía)
check('=1.1+2 → 3.1', calculateFicha(makeFicha({ T: '=1.1+2' })).rows.find(r => r.id === 'T')!.total, 3.1);
check('=2*3.5 → 7', calculateFicha(makeFicha({ T: '=2*3.5' })).rows.find(r => r.id === 'T')!.total, 7);

// Multi-dot auto-ref (ids que no pueden ser literales numéricos)
check('=1.1.1*2 → 14 (ref auto)', calculateFicha(makeFicha({ T: '=1.1.1*2' })).rows.find(r => r.id === 'T')!.total, 14);

// Decimales en funciones
check('=PCT(1000, 9.09) → 90.9', calculateFicha(makeFicha({ T: '=PCT(1000, 9.09)' })).rows.find(r => r.id === 'T')!.total, 90.9);
check('=ROUND2((5+5)*0.14) → 1.4', calculateFicha(makeFicha({ T: '=ROUND2((5+5)*0.14)' })).rows.find(r => r.id === 'T')!.total, 1.4);

// Referencia inválida → validación detectable (MISSING_REF), no silencio
const bad = calculateFicha(makeFicha({ T: '=ref("NOPE")*3' }));
const badHasEvidence = (bad.deepValidationErrors || []).some(e => e.rowId === 'T' && /NOPE/.test(e.message));
console.log(`${badHasEvidence ? 'PASS' : 'FAIL'} | ref inexistente produce evidencia de validación (MISSING_REF)`);

if (failures > 0) {
  console.log(`\n${failures} FALLOS — corrección incompleta`);
  process.exit(1);
}
console.log('\nTODOS LOS CRITERIOS DE ACEPTACIÓN ARITMÉTICOS OK');
