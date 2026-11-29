/**
 * perf-teardown-e2e.ts — PERF-ADN-MOBILE-001 (ADNEGOCIO-MOBILE-PERF-001)
 * ============================================================================
 * Teardown net-zero del entorno de medición (par de perf-provision-e2e.ts):
 * desmonta el tenant, usuarios y tiendas piloto del run vía teardownRunEnv
 * (E2E-RUNNER-ISOLATION — hard-cleanup con guards contra recursos protegidos).
 *
 * Uso:
 *   E2E_TARGET_KIND=project E2E_ALLOWED_REMOTE_REF=lguovmvrozxgssupkwpf \
 *   npx tsx scripts/perf/perf-teardown-e2e.ts [ruta-del-contexto]
 *
 * Sin ruta explícita usa el último contexto del cwd (.e2e-run-contexts/).
 */
import { existsSync, readdirSync, statSync } from 'fs';
import { resolve } from 'path';
import { config as loadEnv } from 'dotenv';
import { teardownRunEnv, runContextPath, gcStaleRunContexts } from '../../e2e/fixtures/run-env';

loadEnv({ path: './.env' });

function latestRunContext(): string | null {
  gcStaleRunContexts();
  const dir = resolve(process.cwd(), '.e2e-run-contexts');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => f.startsWith('e2e-run-context-pid-'))
    .map((f) => ({ f, mtime: statSync(resolve(dir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return files.length ? resolve(dir, files[0].f) : null;
}

async function main() {
  const argPath = process.argv[2];
  const contextPath = argPath || runContextPath() || latestRunContext();
  if (!contextPath || !existsSync(contextPath)) {
    throw new Error(
      '[perf-teardown] No hay contexto de run que desmontar (ni argumento ni .e2e-run-contexts/). ¿Ya se hizo el teardown?',
    );
  }
  await teardownRunEnv(contextPath);
  console.log(`[perf-teardown] net-zero OK → ${contextPath}`);
}

main().catch((e) => {
  console.error('[perf-teardown] ERROR:', e instanceof Error ? e.message : e);
  process.exit(1);
});
