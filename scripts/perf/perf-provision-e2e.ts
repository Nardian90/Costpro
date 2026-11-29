/**
 * perf-provision-e2e.ts — PERF-ADN-MOBILE-001 (ADNEGOCIO-MOBILE-PERF-001)
 * ============================================================================
 * Aprovisiona el entorno de medición de rendimiento móvil contra el proyecto
 * Supabase AISLADO CostproE2E (lguovmvrozxgssupkwpf), reutilizando el ciclo de
 * vida certificado de run-env.ts (E2E-RUNNER-ISOLATION):
 *
 *   - guard CP-INFRA-011 (assertIsolatedDb) — fail-closed contra producción.
 *   - tenant + usuarios + tiendas piloto A/B + productos deterministas del run.
 *
 * NO ejecuta el Playwright global-setup completo: solo materializa la identidad
 * del run y escribe el archivo de credenciales que consume measure-mobile.js
 * (escenario auth-login → storageState).
 *
 * Uso (variables del guard, ver docs/e2e/EJECUCION_LOCAL_AISLADA.md):
 *   E2E_TARGET_KIND=project E2E_ALLOWED_REMOTE_REF=lguovmvrozxgssupkwpf \
 *   E2E_SKIP_PROTECTED_GUARD=1 npx tsx scripts/perf/perf-provision-e2e.ts \
 *     [--creds /tmp/adn-perf-e2e-env.json]
 *
 * E2E_SKIP_PROTECTED_GUARD=1 omite la verificación de los pilotos persistentes
 * del entorno E2E (documentado por el workflow e2e-isolated.yml); la medición
 * usa SOLO recursos del run, nunca los persistentes.
 *
 * Teardown (net-zero): npx tsx scripts/perf/perf-teardown-e2e.ts
 */
import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { config as loadEnv } from 'dotenv';
import { provisionRunEnv } from '../../e2e/fixtures/run-env';

loadEnv({ path: './.env' });

async function main() {
  const ctx = await provisionRunEnv();
  const credsArgIdx = process.argv.indexOf('--creds');
  const credsPath = resolve(
    process.env.PERF_CREDS_PATH ||
      (credsArgIdx >= 0 && process.argv[credsArgIdx + 1]) ||
      '/tmp/adn-perf-e2e-env.json',
  );

  // Contrato de measure-mobile.js (--creds): { admin: { email, password } }.
  // ⚠️ Archivo EFÍMERO (/tmp): nunca commitearlo ni copiarlo al repo.
  writeFileSync(
    credsPath,
    JSON.stringify(
      {
        runId: ctx.runId,
        tenantId: ctx.tenantId,
        admin: { email: ctx.users.admin.email, password: ctx.users.admin.password },
        pilotStoreA: ctx.pilotStoreA,
        pilotStoreB: ctx.pilotStoreB,
        createdAt: ctx.createdAt,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );

  console.log(`[perf-provision] runId=${ctx.runId}`);
  console.log(`[perf-provision] tenant=${ctx.tenantId}`);
  console.log(`[perf-provision] storeA=${ctx.pilotStoreA.name} (${ctx.pilotStoreA.id})`);
  console.log(`[perf-provision] storeB=${ctx.pilotStoreB.name} (${ctx.pilotStoreB.id})`);
  console.log(`[perf-provision] admin=${ctx.users.admin.email}`);
  console.log(`[perf-provision] creds → ${credsPath}`);
}

main().catch((e) => {
  console.error('[perf-provision] ERROR:', e instanceof Error ? e.message : e);
  process.exit(1);
});
