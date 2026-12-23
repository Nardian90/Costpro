/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Generador del read model.
 *
 * Uso (bun):
 *   bun scripts/health/generate-engineering-model.ts            # genera/actualiza el JSON
 *   bun scripts/health/generate-engineering-model.ts --check    # falla si el JSON commiteado está desactualizado
 *
 * El artefacto generado (src/generated/engineering-control-model.json) es una
 * PROYECCIÓN de las fuentes canónicas: se regenera en cada cambio documental
 * (el modo --check lo exige en CI). El modelo NO sustituye a los documentos.
 */

import fs from 'fs';
import path from 'path';
import {
  buildEngineeringControlModel,
  serializeModelForComparison,
} from '../../src/lib/engineering-control/build-model';
import { EngineeringControlModelSchema } from '../../src/lib/engineering-control/schema';

const OUTPUT_PATH = path.join('src/generated', 'engineering-control-model.json');
const CHECK_MODE = process.argv.includes('--check');

function main(): void {
  const repoRoot = process.cwd();
  const model = buildEngineeringControlModel({ repoRoot });

  if (CHECK_MODE) {
    const outputPath = path.join(repoRoot, OUTPUT_PATH);
    if (!fs.existsSync(outputPath)) {
      console.error(`[engineering-model] FALLO (--check): ${OUTPUT_PATH} no existe — ejecutar el generador sin --check`);
      process.exit(1);
    }
    const committed = EngineeringControlModelSchema.safeParse(
      JSON.parse(fs.readFileSync(outputPath, 'utf8'))
    );
    if (!committed.success) {
      console.error(
        `[engineering-model] FALLO (--check): el JSON commiteado no valida el esquema (${committed.error.issues[0]?.message})`
      );
      process.exit(1);
    }
    const currentSerialized = serializeModelForComparison(model);
    const committedSerialized = serializeModelForComparison(committed.data);
    if (currentSerialized !== committedSerialized) {
      console.error(
        `[engineering-model] FALLO (--check): las fuentes canónicas difieren del modelo commiteado — regenerar con:\n` +
          `  bun scripts/health/generate-engineering-model.ts`
      );
      process.exit(1);
    }
    console.log(
      `[engineering-model] OK: modelo commiteado coincide con las fuentes (commit ${model.meta.sourceCommit.slice(0, 10)}, ${model.openItems.length} OIs, ${model.risks.length} riesgos).`
    );
    return;
  }

  const serialized = JSON.stringify(model, null, 2) + '\n';
  const outputPath = path.join(repoRoot, OUTPUT_PATH);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, serialized);
  console.log(
    `[engineering-model] Generado ${OUTPUT_PATH} · commit ${model.meta.sourceCommit.slice(0, 10)} · ` +
      `${model.openItems.length} OIs (${model.executive.totalActive} activos) · ${model.risks.length} riesgos · ` +
      `${model.missions.length} misiones · ${model.map.components.length} componentes del mapa.`
  );
}

main();
