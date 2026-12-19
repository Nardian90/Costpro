import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { rateLimit } from '@/lib/rate-limit';
import { validateOrigin } from '@/lib/csrf';
import { withTracing } from '@/lib/observability';
import { getSupabaseAdminSafe as getSupabaseAdmin } from '@/lib/supabase-admin';
import { logger } from '@/lib/logger';
import { computeArqueo, type CashShiftBreakdown } from '@/lib/cash-arqueo';
import { z } from 'zod';
import { uuidRegex } from '@/validation/schemas';

/**
 * ADNEGOCIO-GW-F6D-001 (F6d — paquete Caja) — POST /api/cash-closures/declare
 *
 * Acción NUEVA en la puerta EXISTENTE /api/cash-closures/* (open/close/reopen):
 * registra la declaración de fondos contados sobre un turno PENDIENTE — el
 * camino del cajero/clerk que antes era un UPDATE directo UI→tabla
 * (`cashService.updateClosure`, H-05). Con esta acción, el dominio Caja
 * queda con una única puerta para todas sus escrituras de turno.
 *
 * Contrato (solo valores DECLARADOS por el humano — el resto se calcula
 * server-side, jamás desde el cliente):
 *   { closure_id, declared_cash, declared_cash_usd?, declared_vouchers?, notes? }
 *
 * Autorización y scoping (antes: solo RLS de membresía activa):
 *   · withAuth (Bearer) + validateOrigin (CSRF) + rate limit por usuario.
 *   · Membresía activa con rol de caja (admin/manager/encargado/clerk) sobre
 *     la tienda del turno — espejo del RPC open_cash_shift y del contrato UI.
 *   · Recurso: la closure debe existir Y pertenecer a una tienda del actor →
 *     404 ERR_NOT_FOUND si es ajena o inexistente (fin del éxito silencioso
 *     del update directo, que RLS filtraba sin avisar).
 *   · Estado: solo turnos 'pendiente' → 409 si el turno ya está cerrado
 *     (el trigger prevent_cash_closure_edit sigue de última barrera).
 *
 * Cálculo server-side (misma fórmula que usaba el cliente — computeArqueo,
 * «espejo EXACTO del RPC close_cash_shift», función isomorfa reutilizada):
 *   · get_cash_shift_expected(store_id) + computeArqueo → system_expected_total
 *     y difference; declared_total = declared_cash + declared_vouchers.
 *   · NUNCA se escriben opening_balance*, status, user_id, store_id ni
 *     closed_at — el cambio de estado vive en las acciones open/close/reopen.
 *
 * Auditoría server-side con actor de sesión (patrón auditSafe F6a/F6c):
 *   cash_declaration_updated — el trigger audit_cash_closures_changes sigue
 *   disparándose (CASH_CLOSURE_UPDATED), pero bajo service_role pierde el
 *   actor (auth.uid() NULL); el evento de la puerta lo restaura.
 */

const r2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

const declareSchema = z.object({
  closure_id: z.string().regex(uuidRegex),
  declared_cash: z.number().min(0).refine((n) => n === r2(n), { message: 'Máximo 2 decimales' }),
  declared_cash_usd: z.number().min(0).refine((n) => n === r2(n), { message: 'Máximo 2 decimales' }).default(0),
  declared_vouchers: z.number().min(0).refine((n) => n === r2(n), { message: 'Máximo 2 decimales' }).default(0),
  notes: z.string().max(1000).nullable().optional(),
});

/** Roles que pueden declarar fondos en un turno pendiente — espejo del RPC
 *  open_cash_shift (has_store_role_as admin/manager/encargado/clerk) y del
 *  contrato de la UI (clerk declara; el cierre requiere canClose). */
const DECLARE_ROLES = ['admin', 'manager', 'encargado', 'clerk'] as const;

function canDeclareOnStore(session: AuthenticatedSession, storeId: string): boolean {
  const user = session.user as { role?: string; memberships?: Array<{ store_id: string; role: string; status: string }> };
  if (user.role === 'admin' || user.role === 'superadmin') return true;
  return (user.memberships ?? []).some(
    (m) => m.store_id === storeId && m.status === 'active' && (DECLARE_ROLES as readonly string[]).includes(m.role),
  );
}

async function auditSafe(
  userId: string | null,
  storeId: string,
  recordId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  // Observacional respecto de la operación ya confirmada: no la bloquea,
  // pero nunca desaparece en silencio (patrón auditSafe F6a).
  try {
    const admin = getSupabaseAdmin();
    if (!admin) {
      logger.error('AUDIT', 'CASH_DECLARE_AUDIT_SKIPPED', { recordId, reason: 'SUPABASE_SERVICE_ROLE_KEY no configurada' });
      return;
    }
    const { error } = await admin.from('audit_logs').insert({
      user_id: userId,
      store_id: storeId,
      action: 'cash_declaration_updated',
      table_name: 'cash_closures',
      record_id: recordId,
      metadata,
    });
    if (error) throw error;
  } catch (e) {
    logger.error('AUDIT', 'CASH_DECLARE_AUDIT_WRITE_FAILED', {
      recordId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { allowed } = await rateLimit(`cash-declare:${session.user.id}`, { windowMs: 60_000, maxRequests: 30 });
  if (!allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });

  const body = await req.json().catch(() => null);
  const parsed = declareSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid data', details: parsed.error.format() }, { status: 400 });
  }
  const { closure_id, declared_cash, declared_cash_usd, declared_vouchers } = parsed.data;
  const notes = typeof parsed.data.notes === 'string' ? parsed.data.notes : null;

  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server config error' }, { status: 500 });

  // 1. Recurso + scoping: la closure debe existir y pertenecer a una tienda
  //    donde el actor tenga rol de caja. Ajena o inexistente → 404 (contrato
  //    F6b/F6c: no se filtra la existencia de recursos de otras tiendas).
  const { data: closure, error: closureError } = await supabaseAdmin
    .from('cash_closures')
    .select('id, store_id, status, user_id, opening_balance_cup, opening_balance_usd')
    .eq('id', closure_id)
    .maybeSingle();
  if (closureError) {
    return NextResponse.json({ error: closureError.message }, { status: 500 });
  }
  if (!closure) {
    return NextResponse.json({ error: 'Turno no encontrado', code: 'ERR_NOT_FOUND' }, { status: 404 });
  }
  if (!canDeclareOnStore(session, closure.store_id)) {
    return NextResponse.json({ error: 'Turno no encontrado', code: 'ERR_NOT_FOUND' }, { status: 404 });
  }

  // 2. Estado: solo turnos pendientes (los cerrados son inmutables — el
  //    trigger prevent_cash_closure_edit es la última barrera).
  if (closure.status !== 'pendiente') {
    return NextResponse.json(
      { error: 'El turno ya está cerrado. Use reopen para reabrirlo antes de declarar.', code: 'ERR_CASH_CLOSURE_LOCKED' },
      { status: 409 },
    );
  }

  // 3. Arqueo server-side: misma fórmula que el cliente usaba (computeArqueo
  //    sobre get_cash_shift_expected — espejo EXACTO del RPC close_cash_shift).
  //    El servidor lee el desglose FRESCO en el momento de la declaración,
  //    igual que hace close_cash_shift al cerrar.
  const { data: expected, error: expectedError } = await supabaseAdmin.rpc('get_cash_shift_expected', {
    p_store_id: closure.store_id,
  });
  if (expectedError) {
    return NextResponse.json({ error: expectedError.message }, { status: 500 });
  }
  const arqueo = computeArqueo(
    (expected ?? {}) as CashShiftBreakdown,
    declared_cash,
    declared_vouchers,
  );
  const declaredTotal = r2(declared_cash + declared_vouchers);

  // 4. UPDATE acotado: solo columnas declaradas + derivadas del arqueo, con
  //    scope de recurso (id + store_id + status) en el origen. NUNCA se
  //    escriben opening_balance*, status, user_id, store_id ni closed_at.
  const { data: updated, error: updateError } = await supabaseAdmin
    .from('cash_closures')
    .update({
      declared_cash,
      declared_cash_usd,
      declared_vouchers,
      declared_total: declaredTotal,
      system_expected_total: arqueo.expected_total,
      difference: arqueo.difference,
      notes,
    })
    .eq('id', closure_id)
    .eq('store_id', closure.store_id)
    .eq('status', 'pendiente')
    .select('id, store_id, status, declared_cash, declared_cash_usd, declared_vouchers, declared_total, system_expected_total, difference, notes, created_at')
    .single();
  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }
  if (!updated) {
    // Fila cambiada de estado entre la lectura y el update (carrera con un
    // cierre): reportar como conflicto, no como éxito silencioso.
    return NextResponse.json(
      { error: 'El turno ya no está pendiente', code: 'ERR_CASH_CLOSURE_LOCKED' },
      { status: 409 },
    );
  }

  // 5. Auditoría server-side con actor de sesión (importes del dominio, mismo
  //    criterio que CASH_SHIFT_OPENED del RPC de apertura).
  await auditSafe(session.user.id, closure.store_id, closure.id, {
    declared_cash,
    declared_cash_usd,
    declared_vouchers,
    declared_total: declaredTotal,
    system_expected_total: arqueo.expected_total,
    difference: arqueo.difference,
    expected_cash: arqueo.expected_cash,
    expected_vouchers: arqueo.expected_vouchers,
  });

  return NextResponse.json({ success: true, data: updated });
}

export const POST = withTracing(
  withAuth(postHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'POST /api/cash-closures/declare'
);
