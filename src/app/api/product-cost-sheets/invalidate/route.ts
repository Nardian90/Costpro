import { NextRequest, NextResponse } from 'next/server';
import { withRole, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { createApiError } from '@/lib/api-errors';
import { invalidateBodySchema } from '@/server/product-cost-sheets/contracts';
import { productCostSheetsErrorResponse } from '@/server/product-cost-sheets/http';
import { productCostSheetsCtx, invalidateStore } from '@/server/product-cost-sheets/service';

/**
 * @file POST /api/product-cost-sheets/invalidate — INVALIDAR FCs DE UNA TIENDA (puerta de dominio)
 * @description ADAPTADOR HTTP DELGADO sobre la puerta `src/server/product-cost-sheets`
 * (ADNEGOCIO-ARCH-GW-F8, lote 3).
 *
 * F3-T05 (deuda resuelta): Endpoint para invalidar FCs de una tienda.
 *
 * Antes esta lógica estaba en useStoreEdit.invalidateFCsForStore usando el
 * cliente Supabase regular (sujeto a RLS). Si el hook se invocaba desde un
 * contexto no-admin, RLS bloqueaba el UPDATE y las FCs no se invalidaban.
 *
 * El endpoint valida que el caller sea admin/manager/encargado/costo de la
 * tienda (o admin global). Tras F8 la escritura se ejecuta en la puerta con el
 * cliente de SESIÓN: la política UPDATE de RLS de `product_cost_sheets` admite
 * exactamente esos roles, por lo que el service role de la fábrica admin ya no
 * es necesario (el resultado —filas afectadas— es idéntico).
 */
async function invalidateHandler(req: NextRequest, session: AuthenticatedSession) {
  try {
    const rlKey = `fc-invalidate:${session.user.id}`;
    const { allowed } = await rateLimit(rlKey, { windowMs: 60_000, maxRequests: 20 });
    if (!allowed) return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });

    if (!validateOrigin(req)) return NextResponse.json(createApiError('INVALID_ORIGIN'), { status: 403 });

    const body = await req.json();
    // Patrón F6a: validación con el contrato de la puerta; cuerpo 400 histórico.
    const validated = invalidateBodySchema.safeParse(body);
    if (!validated.success) {
      return NextResponse.json(
        { ...createApiError('INVALID_DATA'), details: validated.error.format() },
        { status: 400 },
      );
    }

    const payload = await invalidateStore(productCostSheetsCtx(session), validated.data.storeId);
    return NextResponse.json(payload);
  } catch (error: unknown) {
    return productCostSheetsErrorResponse(error);
  }
}

export const POST = withTracing(
  withRole('encargado', invalidateHandler as Parameters<typeof withRole>[1]) as Parameters<typeof withTracing>[0],
  'POST /api/product-cost-sheets/invalidate',
);
