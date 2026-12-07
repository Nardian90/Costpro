/**
 * POST /api/pos/undo — deshacer la venta propia dentro de la ventana de
 * 5 minutos (B-8 MODELO C, Nivel 1 — POS Undo).
 *
 * Body (estricto): { transactionId: UUID, reason: string }
 *
 * Vía server-side canónica del POS Undo (ADNEGOCIO-SEC-B8-VOID-POLICY-C).
 * Antes de esta ruta el navegador invocaba directamente la RPC
 * void_transaction por PostgREST; con la migración de la ACL
 * (20261207120100) esa vía queda cerrada y esta es la única entrada.
 *
 * Capas (en orden):
 *   1. withAuth — sesión autenticada real (actor = session.user.id).
 *   2. validateOrigin — CSRF.
 *   3. rateLimit — 5/min por usuario (mismo presupuesto que /api/reverse).
 *   4. Zod .strict() — sin campos de identidad/tenant/fecha del cliente.
 *   5. Servicio server-only — autoridad única can_pos_undo_transaction
 *      (venta propia + 300 s con reloj de servidor + rol POS en la tienda)
 *      y ejecución void_transaction con service_role + actor de la sesión.
 *   6. La RPC re-valida todo y audita VOID_SALE (POS_UNDO) — última barrera.
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { createApiError } from '@/lib/api-errors';
import { posUndoSaleSchema } from '@/server/pos-undo/contracts';
import { posUndoSale, posUndoErrorResponse } from '@/server/pos-undo/service';

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    if (!validateOrigin(req)) {
      return NextResponse.json(createApiError('INVALID_ORIGIN'), { status: 403 });
    }

    const { allowed } = await rateLimit(`pos-undo:${session.user.id}`, {
      windowMs: 60_000,
      maxRequests: 5,
    });
    if (!allowed) {
      return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(createApiError('INVALID_DATA'), { status: 400 });
    }

    const parsed = posUndoSaleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ...createApiError('INVALID_DATA'),
          details: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
        },
        { status: 400 },
      );
    }

    const result = await posUndoSale({ session }, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return posUndoErrorResponse(e);
  }
}

export const POST = withTracing(
  withAuth(postHandler) as any,
  'POST /api/pos/undo',
);
