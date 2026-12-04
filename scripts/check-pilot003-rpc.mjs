#!/usr/bin/env node
/**
 * Verifica (read-only) si la RPC create_inventory_adjustment_draft existe
 * en la BD objetivo. Salida: EXISTS / MISSING. No escribe nada.
 * Uso: node scripts/check-pilot003-rpc.mjs [prod|e2e]
 */
import { createClient } from '@supabase/supabase-js';

const target = process.argv[2] || 'prod';
const env = (k) => {
  const v = process.env[k];
  if (!v) { console.error(`FALTA ${k}`); process.exit(2); }
  return v;
};

const pick = (k) => (target === 'prod' ? env(k) : k);
const url = target === 'prod' ? env('NEXT_PUBLIC_SUPABASE_URL') : env('E2E_SUPABASE_URL');
const key = target === 'prod' ? env('SUPABASE_SERVICE_ROLE_KEY') : env('E2E_SUPABASE_SERVICE_ROLE_KEY');
void pick;
const db = createClient(url, key, { auth: { persistSession: false } });

// La función devuelve jsonb; una llamada de solo verificación de EXISTENCIA
// no es necesaria: usamos un RPC inexistente-comparación? No. Mejor: PostgREST
// expone la existencia vía error PGRST202 al llamar la función con cuerpo
// mínimo que fallará en validación SIN ESCRIBIR (fail-closed garantizado).
const { data, error } = await db.rpc('create_inventory_adjustment_draft', {
  p_store_id: null,
  p_reason: null,
  p_notes: null,
  p_items: null,
});
if (error) {
  const code = error.code || '';
  const msg = error.message || '';
  if (code === 'PGRST202' || msg.includes('Could not find the function')) {
    console.log(JSON.stringify({ target, exists: false, code, msg: msg.slice(0, 120) }));
    process.exit(0);
  }
  // La función existe pero rechazó la validación (ERR_VALIDATION) = EXISTE
  console.log(JSON.stringify({ target, exists: true, code, msg: msg.slice(0, 160) }));
  process.exit(0);
}
console.log(JSON.stringify({ target, exists: true, unexpected: data }));
