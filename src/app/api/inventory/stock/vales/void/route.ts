import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — puerta de datos del dominio Inventario
import { inventarioCtx, voidValeSalida } from '@/server/inventario/service';
import { voidValeSalidaSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * POST /api/inventory/stock/vales/void
 * Body: { slipId, storeId, reason }
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-004 — anulación de un vale «En Revisión»
 * (migra la RPC directa del navegador en ValesSalidaView). Un vale pending
 * NUNCA movió stock: la anulación no genera movimientos de salida ni altera
 * existencias (defense-in-depth de la RPC: ERR_SLIP_HAS_MOVEMENTS si existieran
 * movimientos ligados). Motivo obligatorio (ERR_REASON_REQUIRED) y auditoría
 * VOID_VALE_SALIDA dentro de la transacción de la RPC.
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`vales-void:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = voidValeSalidaSchema.safeParse(body);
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

    const result = await voidValeSalida(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/inventory/stock/vales/void',
);
