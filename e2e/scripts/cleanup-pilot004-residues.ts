/**
 * PILOT-004 — Limpieza de residuos E2E PREEXISTENTES (canal canónico).
 *
 * Los 2 residuos activos (E2E PILOT A/B de la corrida 2026-12-03 9A5D49
 * del PILOT-003, is_active=true) son PREEXISTENTES a este run: mi corrida
 * E2E-20261204-7182A0 dejó net-zero (teardown HARD-deleted sus stores).
 * Se limpian con hardDeleteTestStore (guardas anti-protegidos activas) para
 * dejar la base aislada limpia antes de la corrida de certificación.
 *
 * Uso: bunx tsx e2e/scripts/cleanup-pilot004-residues.ts
 */
import { hardDeleteTestStore } from '../fixtures/hard-cleanup';

const RESIDUE_STORE_IDS = [
  'c90d5769-6cc5-4a8f-99e8-fa98d2b8aff5', // E2E PILOT A CostPro E2E-20261203-9A5D49
  '637225fa-12e4-4921-8b3e-f9ec7c729247', // E2E PILOT B CostPro E2E-20261203-9A5D49
];

async function main() {
  let deleted = 0;
  for (const id of RESIDUE_STORE_IDS) {
    try {
      await hardDeleteTestStore(id);
      deleted++;
      console.log(`[cleanup-pilot004] store ${id} HARD-deleted`);
    } catch (e) {
      console.error(`[cleanup-pilot004] store ${id} falló:`, e);
    }
  }
  console.log(`[cleanup-pilot004] listos: ${deleted}/${RESIDUE_STORE_IDS.length}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
