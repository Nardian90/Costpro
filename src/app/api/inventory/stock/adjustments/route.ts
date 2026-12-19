import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — puerta de datos del dominio Inventario
import { inventarioCtx, listAdjustments, createAdjustmentDraft } from '@/server/inventario/service';
import { createAdjustmentDraftSchema } from '@/server/inventario/contracts';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/adjustments?storeId=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — listado de ajustes documentales de la
 * tienda (migra el queryFn directo de InventoryAdjustmentsView: mismos embeds
 * items/products/creator/source_physical_inventory, mismo orden y límite).
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    const storeId = sp.get('storeId') || sp.get('store_id') || '';
    const limitRaw = sp.get('limit') || '';
    if (!storeId) {
      return NextResponse.json(
        { error: 'storeId es requerido', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }

    const result = await listAdjustments(inventarioCtx(session), {
      storeId,
      ...(limitRaw ? { limit: Number(limitRaw) } : {}),
    });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

/**
 * POST /api/inventory/stock/adjustments
 * Body: { storeId, reason, notes, items: [{product_id, expected_quantity, counted_quantity}] }
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-003 — creación del borrador de ajuste como
 * UNA SOLA unidad transaccional (migra los 2 INSERT independientes del
 * navegador: cabecera + líneas en un statement; si algo falla, NADA se crea —
 * jamás cabeceras huérfanas). La ruta valida el cuerpo con el contrato Zod
 * del dominio (fail-fast 400) y la puerta verifica membresía, pertenencia de
 * productos y ejecuta el insert anidado con el JWT del usuario (RLS activa).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    // Rate limit de escritura (mismo patrón que visibilidad / recepciones).
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`stock-adjustments:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = createAdjustmentDraftSchema.safeParse(body);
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

    const result = await createAdjustmentDraft(inventarioCtx(session), parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withStoreAccess(getHandler) as any,
  'GET /api/inventory/stock/adjustments',
);

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/inventory/stock/adjustments',
);
