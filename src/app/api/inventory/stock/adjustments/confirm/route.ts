import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — puerta de datos del dominio Inventario
import { inventarioCtx, confirmAdjustment } from '@/server/inventario/service';
import { confirmAdjustmentSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * POST /api/inventory/stock/adjustments/confirm
 * Body: { adjustmentId, storeId }
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — confirmación de un ajuste pendiente
 * (migra las RPC directas del navegador en InventoryAdjustmentsView y
 * PhysicalInventoryDetail). La barrera transaccional y de rol (INV-005) es la
 * RPC confirm_inventory_adjustment: lock FOR UPDATE, guard de gestión en la
 * tienda del documento, stock + kardex + estado + auditoría ADJUSTMENT_CONFIRMED
 * en UNA transacción (un fallo revierte todo). La puerta verifica sesión,
 * membresía y estado previamente para entregar errores limpios y estables
 * (ERR_NOT_PENDING / ERR_ADJUSTMENT_CONFIRMATION_NOT_ALLOWED / …).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`stock-adjustments-confirm:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = confirmAdjustmentSchema.safeParse(body);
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

    const result = await confirmAdjustment(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/inventory/stock/adjustments/confirm',
);
