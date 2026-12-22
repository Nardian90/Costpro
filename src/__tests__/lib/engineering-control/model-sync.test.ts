import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Sincronización modelo ↔ generador.
 *
 * Corrección del hallazgo Codex del `36e151708` (2026-12-23): «Run the
 * generated-model check in CI». El chequeo `model:check` solo estaba declarado
 * en package.json: NINGÚN workflow lo ejecutaba y ningún test comparaba el
 * modelo commiteado con una regeneración.
 *
 * POR QUÉ ESTE TEST CIERRA EL HUECO:
 * `map-model.ts` (COMPONENT_SEEDS/EDGE_SEEDS) y `history.ts`
 * (METRIC_SERIES/MISSION_HISTORY/QUALITY_FIGURES) NO están entre las fuentes
 * hasheadas en runtime (`SOURCE_PATHS`): cambiar sus constantes sin
 * regenerar el JSON deja la frescura VERDE con datos del tablero obsoletos.
 * Este test regenera el modelo EN MEMORIA desde las fuentes actuales + las
 * constantes del generador vigentes y lo compara con el artefacto commiteado
 * (misma lógica que `model:check`; comparación sin procedencia volátil).
 *
 * Cableado en CI: la suite corre en el workflow «Test Coverage»
 * (bun run test:coverage), de modo que un JSON desactualizado NO puede
 * pasar CI inadvertidamente — sin modificar .github/workflows (la rama del
 * propietario R36 mantiene cambios paralelos sobre ci.yml y este PR no
 * debe chocar con ellos).
 */

import {
  buildEngineeringControlModel,
  serializeModelForComparison,
  GENERATOR_VERSION,
} from '@/lib/engineering-control/build-model';
import { EngineeringControlModelSchema } from '@/lib/engineering-control/schema';

const MODEL_PATH = path.join(process.cwd(), 'src/generated/engineering-control-model.json');

describe('Sincronización modelo commiteado ↔ generación (hallazgo Codex 2026-12-23)', () => {
  it('1. El JSON commiteado ES la generación actual: fuentes + constantes del generador (map-model/history) sin drift', () => {
    const committed = EngineeringControlModelSchema.parse(JSON.parse(fs.readFileSync(MODEL_PATH, 'utf8')));
    // Regenera EN MEMORIA con las fuentes y constantes ACTUALES del árbol.
    // Si alguien editó map-model.ts/history.ts (o cualquier fuente canónica)
    // sin regenerar el artefacto, la comparación difiere y el test falla.
    const regenerated = buildEngineeringControlModel({ repoRoot: process.cwd() });
    const generated = serializeModelForComparison(regenerated);
    const checkedIn = serializeModelForComparison(committed);
    // Comparación con FALLO RÁPIDO: un expect(a).toBe(b) sobre serializados de
    // cientos de KB hace que el runner intente un diff gigante y se cuelgue;
    // se reporta el punto exacto de divergencia sin difs masivos.
    if (generated !== checkedIn) {
      let offset = 0;
      const min = Math.min(generated.length, checkedIn.length);
      while (offset < min && generated[offset] === checkedIn[offset]) offset++;
      throw new Error(
        `El modelo commiteado está DESACTUALIZADO respecto a la generación ` +
          `(difieren desde el offset ${offset}/${min}; longitudes ` +
          `${generated.length} vs ${checkedIn.length}). Regenerar con "bun run model:generate".\n` +
          `Generado:   …${generated.slice(Math.max(0, offset - 70), offset + 70)}…\n` +
          `Commiteado: …${checkedIn.slice(Math.max(0, offset - 70), offset + 70)}…`
      );
    }
  });

  it('2. La versión del generador del artefacto es la vigente (bump al cambiar reglas de derivación)', () => {
    const committed = EngineeringControlModelSchema.parse(JSON.parse(fs.readFileSync(MODEL_PATH, 'utf8')));
    // La versión registrada en el artefacto debe ser exactamente la del código
    // (el test 1 ya garantiza que el contenido coincide con la generación).
    expect(committed.meta.generatorVersion).toBe(GENERATOR_VERSION);
  });
});
