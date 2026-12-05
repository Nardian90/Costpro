/**
 * PILOT-006 — Limpieza de residuos E2E PREEXISTENTES (canal canónico).
 *
 * Contexto: durante la verificación local del spec warehouse-material-request
 * (modo create), una provisión de run (E2E-20261205-EEF237) quedó huérfana
 * por la secuencia de re-ejecuciones de diagnóstico (los runs B8C922 y 8AEA93
 * terminaron net-zero; el guardrail detectó el residuo de EEF237). Los
 * residuos son: 2 tiendas piloto del run + 4 usuarios del plantel demo del run
 * (adm/usr/wh/enc @costpro.test). NINGUNO es dato de negocio.
 *
 * Se limpia con hardDeleteTestStore / hardDeleteRunUser (guardas
 * anti-protegidos activas — mismo canal que cleanup-pilot004-residues.ts).
 *
 * Uso (con el .env del proyecto AISLADO activo):
 *   bunx tsx e2e/scripts/cleanup-pilot006-residues.ts
 */
import { hardDeleteTestStore, hardDeleteRunUser, countE2EResiduals } from '../fixtures/hard-cleanup';

const RESIDUE_STORE_IDS = [
  '73b1ae11-3c0b-46c0-86af-e4bb3af093af', // E2E PILOT A CostPro E2E-20261205-EEF237
  'f4c5459d-887c-4f81-aeed-4d4c12ea649c', // E2E PILOT B CostPro E2E-20261205-EEF237
];

const RESIDUE_USER_IDS = [
  'e3879ef6-5f41-42b2-bf65-2708a07c023e', // e2e-e2e20261205eef237-adm@costpro.test
  'b95914c3-2a87-41d9-be15-45723b7cd856', // e2e-e2e20261205eef237-usr@costpro.test
  'ebeffaef-d015-4245-be12-7b52ba1d05c0', // e2e-e2e20261205eef237-wh@costpro.test
  'cf40ce14-48a7-4d66-a378-4ed8d026dc08', // e2e-e2e20261205eef237-enc@costpro.test
];

async function main() {
  let stores = 0;
  for (const id of RESIDUE_STORE_IDS) {
    try {
      await hardDeleteTestStore(id);
      stores++;
      console.log(`[cleanup-pilot006] store ${id} HARD-deleted`);
    } catch (e) {
      console.error(`[cleanup-pilot006] store ${id} falló:`, e);
    }
  }
  let users = 0;
  for (const id of RESIDUE_USER_IDS) {
    try {
      const ok = await hardDeleteRunUser(id);
      if (ok) {
        users++;
        console.log(`[cleanup-pilot006] user ${id} HARD-deleted`);
      } else {
        console.log(`[cleanup-pilot006] user ${id} ya no existe (idempotente)`);
      }
    } catch (e) {
      console.error(`[cleanup-pilot006] user ${id} falló:`, e);
    }
  }
  const resid = await countE2EResiduals();
  console.log(
    `[cleanup-pilot006] listos: ${stores}/${RESIDUE_STORE_IDS.length} tiendas, ` +
      `${users}/${RESIDUE_USER_IDS.length} usuarios · guardrail tras limpieza: stores=${resid.stores} users=${resid.users}`,
  );
}

main().catch((e) => { console.error(e); process.exit(1); });
