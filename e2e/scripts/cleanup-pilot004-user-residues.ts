/**
 * PILOT-004 — Limpieza de residuos E2E PREEXISTENTES en usuarios (canal canónico).
 *
 * El guard detecta users=35: todos preexistentes (32 del 2026-12-03 de las
 * corridas del PILOT-003 y 3 del 2026-12-02); mi corrida del 2026-12-04 dejó
 * net-zero (0 usuarios propios). Se limpian con sweepResidualsSince desde el
 * 2026-12-02 (guardas anti-protegidos activas dentro del helper) para dejar
 * la base aislada bajo el umbral del guard antes de la corrida de
 * certificación.
 *
 * Uso: bunx tsx e2e/scripts/cleanup-pilot004-user-residues.ts
 */
import { sweepResidualsSince } from '../fixtures/hard-cleanup';

async function main() {
  const result = await sweepResidualsSince('2026-12-02T00:00:00Z', []);
  console.log(
    `[cleanup-pilot004-users] sweep completado — stores=${result.stores} users=${result.users}`,
  );
}

main().catch((e) => { console.error(e); process.exit(1); });
