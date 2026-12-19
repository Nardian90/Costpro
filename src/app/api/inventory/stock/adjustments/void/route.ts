import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — puerta de datos del dominio Inventario
import { inventarioCtx, voidAdjustment } from '@/server/inventario/service';
import { voidAdjustmentSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * POST /api/inventory/stock/adjustments/void
 * Body: { adjustmentId, storeId }
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — anulación de un ajuste pendiente (sin
 * efecto en stock; migra la RPC directa del navegador en handleVoid). La RPC
 * void_inventory_adjustment mantiene su transacción, lock FOR UPDATE y guard
 * de acceso por la tienda del documento (pending → voided; el trigger V2.11
 * rechaza cualquier otra transición).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`stock-adjustments-void:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = voidAdjustmentSchema.safeParse(body);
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

    const result = await voidAdjustment(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/inventory/stock/adjustments/void',
);
