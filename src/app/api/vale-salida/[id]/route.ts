/**
 * PUT /api/vale-salida/[id]
 *
 * Edita un Vale de Salida guardado «En Revisión» (estado 'pending') — MEJORA
 * 1.1 de la misión ADN-OPS-SALES-IMPROVEMENTS-001.
 *
 * Actualiza el documento ORIGINAL (conserva slip_id, slip_number, fechas,
 * creador y estado 'pending') reemplazando líneas y observaciones vía la RPC
 * update_vale_salida_pending. Sin movimientos de inventario.
 *
 * TRUST BOUNDARY (idéntico a POST /api/vale-salida/pending):
 *   - slip_id   → del path param (validado UUID)
 *   - user_id   → derivado de session.user.id (JWT), NUNCA del body
 *   - unit_cost → NUNCA del body (la RPC toma el snapshot server-side)
 *   - La RPC valida internamente: status='pending' (lock FOR UPDATE),
 *     has_store_access_as, items/OT (mismas reglas que la creación).
 *
 * El body SOLO puede enviar:
 *   - items[] (product_id, variant_id, quantity, production_order_item_id)
 *   - production_order_id (opcional)
 *   - notes (requerido)
 */

import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { z } from 'zod';
import { uuidLoose } from '@/validation/api-schemas';
import { mapValeRpcErrorToHttpStatus, mapValeRpcErrorToUserMessage } from '@/lib/vale-salida/errors';

// =====================================================================
// Schema de validación — SOLO campos del body que el cliente puede enviar
// (mismas reglas por ítem que POST /api/vale-salida/pending)
// =====================================================================
const valeItemSchema = z.object({
  product_id: uuidLoose,
  variant_id: uuidLoose.nullable().optional(),
  quantity: z.number().positive({ message: 'quantity debe ser > 0' }),
  production_order_item_id: uuidLoose.nullable().optional(),
});

const valeUpdateSchema = z.object({
  items: z.array(valeItemSchema).min(1, { message: 'items no puede estar vacío' }),
  production_order_id: uuidLoose.nullable().optional(),
  notes: z.string().min(1, { message: 'notes es requerido' }).max(2000),
});

// =====================================================================
// Handler
// =====================================================================
async function putHandler(request: NextRequest, session: AuthenticatedSession) {
  // ── 1. slip_id del path (validado UUID) ──
  const match = request.nextUrl?.pathname?.match(/\/api\/vale-salida\/([^/]+)$/);
  const slip_id = match?.[1];
  if (!slip_id) {
    return NextResponse.json({ error: 'slip_id no encontrado en URL' }, { status: 400 });
  }
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(slip_id)) {
    return NextResponse.json({ error: 'slip_id inválido' }, { status: 400 });
  }

  // ── 2. Parse + validate body ──
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }

  const parsed = valeUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validación fallida', details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { items, production_order_id, notes } = parsed.data;

  // ── 3. Invocar RPC update_vale_salida_pending (service_role; p_user_id
  //      proviene del JWT, NUNCA del body) ──
  const admin = getSupabaseAdminSafe();
  if (!admin) {
    return NextResponse.json({ error: 'Servicio no disponible' }, { status: 503 });
  }

  const { data: result, error: rpcErr } = await admin.rpc('update_vale_salida_pending', {
    p_slip_id: slip_id,
    p_items: items,
    p_production_order_id: production_order_id ?? null,
    p_notes: notes,
    p_user_id: session.user.id, // ← TRUST BOUNDARY: from JWT, not body
  });

  // ── 4. Mapear errores RPC → HTTP (mapa canónico del módulo) ──
  if (rpcErr) {
    const msg = rpcErr.message || '';
    const status = mapValeRpcErrorToHttpStatus(msg);
    const userMessage = mapValeRpcErrorToUserMessage(msg);
    return NextResponse.json({ error: userMessage, rpc_error: msg }, { status });
  }

  return NextResponse.json(result);
}

// =====================================================================
// Export con withAuth + withSecurity (CSRF + rate limit)
// =====================================================================
export const PUT = withAuth(withSecurity(putHandler, {
  rateLimitKey: 'vale-salida-update:put',
  maxRequests: 10, // 10/min por usuario
}));
