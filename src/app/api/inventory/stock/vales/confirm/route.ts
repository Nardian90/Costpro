import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — puerta de datos del dominio Inventario
import { inventarioCtx, confirmValeSalida } from '@/server/inventario/service';
import { confirmValeSalidaSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * POST /api/inventory/stock/vales/confirm
 * Body: { slipId, storeId }
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — confirmación de un vale «En Revisión»
 * (migra la RPC directa del navegador en ValesSalidaView). Operación de ALTO
 * RIESGO: descuenta existencias, registra movimientos de inventario y consume
 * órdenes de producción. La barrera transaccional es la RPC confirm_vale_salida:
 * lock FOR UPDATE del slip (confirmación duplicada → ERR_NOT_PENDING, jamás dos
 * descuentos), guard de acceso de la tienda del documento, costo re-leído con
 * lock, consumo de OT exactamente una vez y auditoría CONFIRM_VALE_SALIDA en la
 * MISMA transacción. La puerta verifica sesión, membresía y estado previamente
 * para entregar errores limpios y estables (404/409/403).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`vales-confirm:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = confirmValeSalidaSchema.safeParse(body);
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

    const result = await confirmValeSalida(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/inventory/stock/vales/confirm',
);
