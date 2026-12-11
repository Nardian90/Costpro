#!/usr/bin/env node
/**
 * ADNEGOCIO-ARCH-SEC-F1+F2-001 (continuación) — F1: exploración read-only del
 * piloto E2E para diseñar la validación reversible del hardening DB preparado.
 */
import fs from 'node:fs';

const TOKEN = (fs.readFileSync('/home/z/my-project/upload/folder/aece4b15/prompt-inicio-costpro (Ok).txt', 'utf8')
  .match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m) || [])[1]?.trim();
const REF = 'lguovmvrozxgssupkwpf'; // CostproE2E

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 500); }
  return { status: res.status, ok: res.ok, body };
}

const out = { generated: new Date().toISOString(), proposito: 'exploración piloto E2E (read-only)' };

out.tiendas = await q(`
SELECT s.id, s.name,
  (SELECT count(*) FROM user_store_memberships m WHERE m.store_id = s.id AND m.status='active') AS miembros_activos
FROM stores s ORDER BY s.created_at LIMIT 6;`);

// Encargado del piloto A (usuario real usado en H-05: ba6fbb9d…)
out.usuarios_piloto = await q(`
SELECT m.user_id, p.role AS rol_global, m.store_id, m.role AS rol_tienda, m.status
FROM user_store_memberships m JOIN profiles p ON p.id = m.user_id
WHERE m.status='active' AND m.role IN ('encargado','manager')
ORDER BY m.store_id LIMIT 8;`);

// Servicios y recepciones disponibles por tienda
out.servicios_por_tienda = await q(`
SELECT store_id, count(*) AS servicios FROM received_services GROUP BY store_id ORDER BY store_id;`);

out.recepciones_por_tienda = await q(`
SELECT store_id, count(*) AS recepciones FROM receipts GROUP BY store_id ORDER BY store_id;`);

// Un ejemplo concreto: servicio de la tienda A + recepción con ítems de la tienda B
out.ejemplo_servicio = await q(`
SELECT rs.id, rs.store_id, rs.status, rs.service_number FROM received_services rs
WHERE rs.status='active' ORDER BY rs.created_at DESC LIMIT 3;`);

out.ejemplo_recepcion_con_items = await q(`
SELECT r.id AS receipt_id, r.store_id, r.status,
  (SELECT count(*) FROM receipt_items ri WHERE ri.receipt_id = r.id) AS items
FROM receipts r WHERE r.status='active' ORDER BY r.created_at DESC LIMIT 3;`);

out.funcion_viva = await q(`
SELECT pg_get_functiondef(p.oid) AS def
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname='public' AND proname='get_product_cost_analysis';`);

fs.writeFileSync(new URL('./f1-exploracion-e2e.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('tiendas:', JSON.stringify(out.tiendas.body));
console.log('usuarios piloto:', JSON.stringify(out.usuarios_piloto.body));
console.log('servicios por tienda:', JSON.stringify(out.servicios_por_tienda.body));
console.log('recepciones por tienda:', JSON.stringify(out.recepciones_por_tienda.body));
console.log('ejemplo servicio:', JSON.stringify(out.ejemplo_servicio.body));
console.log('ejemplo recepción:', JSON.stringify(out.ejemplo_recepcion_con_items.body));
console.log('def RPC (primeros 200):', String(JSON.stringify(out.funcion_viva.body)).slice(0, 200));
