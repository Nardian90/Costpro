/**
 * ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-002 — limpieza de residuos E2E
 * PREEXISTENTES en la BD aislada (no producidos por esta sesión).
 * Usa exclusivamente las funciones sanitizadas de e2e/fixtures/hard-cleanup.ts
 * (guardas de tiendas/usuarios protegidos + RPC server-side).
 * Ejecutar con: bun e2e/scripts/cleanup-cinematic-preexisting-residues.ts
 * El .env activo debe ser el del proyecto AISLADO (el guard fail-closed protege).
 */
import { config as loadEnv } from 'dotenv';
import {
  countE2EResiduals,
  hardDeleteRunUser,
  hardDeleteTestStore,
} from '../fixtures/hard-cleanup';
import { isProtectedStore } from '../fixtures/protected-resources';

loadEnv({ path: './.env' });

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

async function rest(table: string, query: string): Promise<unknown[]> {
  const res = await fetch(`${URL}/rest/v1/${table}?${query}`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}` },
  });
  return (await res.json()) as unknown[];
}

async function main() {
  const before = await countE2EResiduals();
  console.log(`[cleanup] residuos antes: stores=${before.stores} users=${before.users}`);

  // ── Tiendas: patrón test NO protegido (mismo filtro que countE2EResiduals) ──
  if (before.stores > 0) {
    const storeOr = 'or=(name.ilike.E2E80*,name.ilike."E2E *",name.ilike."E2E-*",name.ilike.E2E2-*,name.ilike."ESEC TEST*",name.ilike."FASE-D TEST*",name.ilike."AUDIT *",name.ilike."HOT *",name.ilike.REM-F4*,name.ilike."Updated Name E2E",name.ilike."Test Store*",name.ilike.TEST-*)';
    const rows = (await rest('stores', `select=id,name&is_archived=eq.false&${storeOr}&limit=50`)) as Array<{ id: string; name: string }>;
    for (const s of rows) {
      if (isProtectedStore(s.id, s.name)) {
        console.log(`[cleanup] tienda PROTEGIDA — se omite: ${s.name}`);
        continue;
      }
      const ok = await hardDeleteTestStore(s.id).then(() => true).catch((e) => {
        console.error(`[cleanup] FALLO tienda ${s.name}:`, String(e).slice(0, 160));
        return false;
      });
      console.log(`[cleanup] tienda "${s.name}" → ${ok ? 'eliminada' : 'NO eliminada'}`);
    }
  }

  // ── Usuarios: patrón test NO protegido ──────────────────────────────────────
  const profs = (await rest('profiles', 'select=id,email&deleted_at=is.null&or=(email.ilike.e2e-*,email.ilike.e2e80-*,email.ilike.e2e2-*,email.ilike.hot-test-*,email.ilike.hot-regular@*,email.ilike.f06dr-*,email.ilike.audit-ph3-*,email.ilike.esec-*,email.ilike.gate-f406d-*)&limit=50')) as Array<{ id: string; email: string | null }>;
  for (const p of profs) {
    const email = p.email || '';
    const masked = email.slice(0, 8) + '***' + (email.includes('@') ? email.slice(email.indexOf('@')) : '');
    const ok = await hardDeleteRunUser(p.id).catch((e) => {
      console.error(`[cleanup] FALLO ${masked}:`, String(e).slice(0, 160));
      return false;
    });
    console.log(`[cleanup] usuario ${masked} → ${ok ? 'eliminado' : 'NO eliminado'}`);
  }

  const after = await countE2EResiduals();
  console.log(`[cleanup] residuos después: stores=${after.stores} users=${after.users}`);
  if (after.stores === 0 && after.users === 0) {
    console.log('[cleanup] PASS — net zero alcanzado (BD aislada limpia)');
  } else {
    console.error('[cleanup] FAIL — persisten residuos, revisar manualmente');
    process.exit(1);
  }
}

main();
