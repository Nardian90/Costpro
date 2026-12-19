import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — puerta de datos del dominio Inventario
import { inventarioCtx, quickAdjustStock } from '@/server/inventario/service';
import { quickAdjustStockSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * POST /api/inventory/stock/adjustments/quick
 * Body: { storeId, productId, quantityDelta, unitCostAdjustment?, reason, operationDate? }
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — ajuste rápido de un producto (migra la
 * RPC directa perform_inventory_adjustment del hook useAdjustStock). La MISMA
 * RPC canónica es la unidad transaccional (lock FOR UPDATE del producto,
 * validate_operation_date forward-only, WAC vía fn_recalc_wac si Δ>0,
 * registro de movimiento) — la puerta no la reimplementa: verifica sesión y
 * membresía, valida el contrato y reenvía los parámetros íntegros. La cola
 * offline (/api/sync/batch) queda intacta y acepta el mismo payload.
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`stock-adjustments-quick:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = quickAdjustStockSchema.safeParse(body);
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

    const result = await quickAdjustStock(inventarioCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/inventory/stock/adjustments/quick',
);
