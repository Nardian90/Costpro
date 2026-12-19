import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canViewStore } from '@/lib/roles';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-008 — auditoría server-side consolidada
import { auditEventSchema } from '@/server/audit/events';
import {
  logSaleBelowCost,
  logNegativeSaleAttempt,
  logRatesConfirmed,
} from '@/server/audit/service';

/**
 * POST /api/audit/events
 * Body: { type: 'sale_below_cost' | 'sale_negative_rejected' | 'rates_confirmed', … }
 *
 * Ruta ESTRECHA y autenticada para los eventos de auditoría que se originan
 * en una interacción del navegador (advertencias e intentos) y que NO están
 * ligados a una operación que ya corre por una puerta (esos los registra el
 * servicio de su dominio — §4.4 del encargo). Contratos por evento:
 *
 *  · Actor: SIEMPRE la sesión (session.user.id). El body no admite user_id.
 *  · Tienda: storeId del evento validado contra la membresía/administración
 *    REAL del usuario (canViewStore) → 403 si es ajena.
 *  · Recurso: sale_below_cost re-verifica que el producto exista y sea de
 *    la tienda indicada (SELECT con el cliente de la sesión — RLS activa);
 *    un producto inexistente/ajeno → 404 SIN revelar recursos de otros.
 *  · Acción/metadata: fijados por el servidor según el tipo — el navegador
 *    no puede insertar una acción arbitraria ni metadata libre.
 *  · Confirmación honesta: si el insert falla → 500 ERR_AUDIT_WRITE_FAILED
 *    (el cliente sabe que NO quedó registrada la auditoría).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`audit-events:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = auditEventSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Parámetros inválidos',
          code: 'ERR_VALIDATION',
          details: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
        },
        { status: 400 },
      );
    }
    const event = parsed.data;
    const actorId = session.user.id;

    // Autorización de tienda — el storeId del navegador NUNCA es autoridad.
    if (!canViewStore(session.user, event.storeId)) {
      return NextResponse.json(
        { error: 'No tienes acceso a esta tienda', code: 'ERR_UNAUTHORIZED' },
        { status: 403 },
      );
    }

    if (event.type === 'sale_below_cost') {
      // Recurso verificado: el producto debe existir y pertenecer a la tienda
      // del evento (RLS del usuario — un producto ajeno no es visible).
      const db = getSupabaseForSession(session);
      const { data: product, error: productError } = await db
        .from('products')
        .select('id, store_id')
        .eq('id', event.productId)
        .eq('store_id', event.storeId)
        .maybeSingle();
      if (productError) {
        return NextResponse.json(
          { error: 'No se pudo verificar el producto', code: 'ERR_QUERY' },
          { status: 500 },
        );
      }
      if (!product) {
        return NextResponse.json(
          { error: 'El producto no existe en esta tienda', code: 'ERR_PRODUCT_NOT_FOUND' },
          { status: 404 },
        );
      }
      const result = await logSaleBelowCost(actorId, event);
      if (!result.ok) {
        return NextResponse.json(
          { error: `La auditoría no pudo registrarse: ${result.error}`, code: 'ERR_AUDIT_WRITE_FAILED' },
          { status: 500 },
        );
      }
      return NextResponse.json({ recorded: true }, { status: 201 });
    }

    if (event.type === 'sale_negative_rejected') {
      const result = await logNegativeSaleAttempt(actorId, event);
      if (!result.ok) {
        return NextResponse.json(
          { error: `La auditoría no pudo registrarse: ${result.error}`, code: 'ERR_AUDIT_WRITE_FAILED' },
          { status: 500 },
        );
      }
      return NextResponse.json({ recorded: true }, { status: 201 });
    }

    // rates_confirmed
    const result = await logRatesConfirmed(actorId, event);
    if (!result.ok) {
      return NextResponse.json(
        { error: `La auditoría no pudo registrarse: ${result.error}`, code: 'ERR_AUDIT_WRITE_FAILED' },
        { status: 500 },
      );
    }
    return NextResponse.json({ recorded: true }, { status: 201 });
  } catch (e) {
    console.error('[audit-events-gateway] error no esperado:', e);
    return NextResponse.json(
      { error: 'Error interno del servidor', code: 'ERR_INTERNAL' },
      { status: 500 },
    );
  }
}

export const POST = withTracing(
  withAuth(withSecurity(postHandler) as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'POST /api/audit/events',
);
