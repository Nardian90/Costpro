/**
 * ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-002 — listado (solo lectura) de
 * residuos E2E en la BD aislada. No elimina nada.
 */
import { config as loadEnv } from 'dotenv';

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
  const storeOr = 'or=(name.ilike.E2E80*,name.ilike."E2E *",name.ilike."E2E-*",name.ilike.E2E2-*,name.ilike."ESEC TEST*",name.ilike."FASE-D TEST*",name.ilike."AUDIT *",name.ilike."HOT *",name.ilike.REM-F4*,name.ilike."Updated Name E2E",name.ilike."Test Store*",name.ilike.TEST-*)';
  const stores = await rest('stores', `select=id,name,created_at&is_archived=eq.false&${storeOr}&limit=20`);
  console.log(`[list] tiendas residuales: ${stores.length}`);
  for (const s of stores as Array<Record<string, string>>) {
    console.log(`  - ${s.name} (creada ${s.created_at?.slice(0, 10)})`);
  }
  const profs = await rest('profiles', 'select=id,email,created_at&deleted_at=is.null&or=(email.ilike.e2e-*,email.ilike.e2e80-*,email.ilike.e2e2-*,email.ilike.hot-test-*,email.ilike.hot-regular@*,email.ilike.f06dr-*,email.ilike.audit-ph3-*,email.ilike.esec-*,email.ilike.gate-f406d-*)&limit=20');
  console.log(`[list] usuarios residuales: ${profs.length}`);
  for (const p of profs as Array<Record<string, string>>) {
    const e = p.email || '';
    console.log(`  - ${e.slice(0, 8)}***${e.includes('@') ? e.slice(e.indexOf('@')) : ''} (creado ${p.created_at?.slice(0, 10)})`);
  }
}

main();
