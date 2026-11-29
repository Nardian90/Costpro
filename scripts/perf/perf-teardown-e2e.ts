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
import { hardDeleteRunUser, hardDeleteRunTenantStores, deleteRunTenantIfEmpty } from '../../e2e/fixtures/hard-cleanup';

loadEnv({ path: './.env' });

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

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

/**
 * Modo recuperación (--run-id <RUN_ID>): teardown de un run cuyo context file
 * no llegó a escribirse (provisioning interrumpido). Resuelve usuarios por el
 * patrón de email del run (e2e-<slug>-*@costpro.test) y el tenant por nombre
 * (E2E TENANT <RUN_ID>) — mismos guards de hard-cleanup (identidades
 * protegidas intocables). Los deletes son best-effort idempotentes.
 */
async function teardownByRunId(runId: string): Promise<void> {
  const slug = runId.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const headers = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };

  // 1) Tenant del run por nombre exacto.
  const tenantRes = await fetch(
    `${SUPABASE_URL}/rest/v1/tenants?name=eq.${encodeURIComponent(`E2E TENANT ${runId}`)}&select=id&limit=1`,
    { headers },
  );
  const tenants: Array<{ id: string }> = tenantRes.ok ? await tenantRes.json() : [];
  const tenantId = tenants[0]?.id;

  // 2) Usuarios del run por patrón de email (paginado, filtro cliente).
  const userIds: string[] = [];
  let page = 1;
  for (;;) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=200&page=${page}`, { headers });
    if (!res.ok) throw new Error(`[perf-teardown] list users HTTP ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as { users?: Array<{ id: string; email?: string }> };
    const users = data.users || [];
    if (users.length === 0) break;
    for (const u of users) {
      if (u.email && u.email.includes(`-${slug}-`) && u.email.endsWith('@costpro.test')) userIds.push(u.id);
    }
    if (users.length < 200) break;
    page++;
  }
  console.log(`[perf-teardown] run=${runId}: ${userIds.length} usuario(s), tenant=${tenantId || '—'}`);

  // 3) Tiendas del tenant primero (FKs), luego identidades, luego tenant.
  if (tenantId) {
    const n = await hardDeleteRunTenantStores(tenantId);
    if (n > 0) console.log(`[perf-teardown] ${n} tienda(s) del tenant eliminada(s)`);
  }
  for (const id of userIds) {
    const ok = await hardDeleteRunUser(id);
    if (!ok) console.warn(`[perf-teardown] WARN: usuario ${id} pudo no eliminarse del todo`);
  }
  if (tenantId) {
    const deleted = await deleteRunTenantIfEmpty(tenantId);
    console.log(`[perf-teardown] tenant ${deleted ? 'eliminado' : 'conservado (no vacío)'}`);
  }
}

async function main() {
  const runIdIdx = process.argv.indexOf('--run-id');
  if (runIdIdx >= 0) {
    const runId = process.argv[runIdIdx + 1];
    if (!runId) throw new Error('[perf-teardown] --run-id requiere el RUN_ID');
    await teardownByRunId(runId);
    return;
  }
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
