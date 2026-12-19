import { NextRequest, NextResponse } from 'next/server';
import { withAuth, withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta de escritura del Catálogo
// (mutaciones por-recurso: withAuth + autorización contra la tienda REAL del
//  recurso en el servicio — loadProductRow/RLS + assertStoreAccess; el cliente
//  NO provee storeId para estas operaciones)
import { productosCtx, updateProduct, deleteProduct } from '@/server/productos/service';
import { updateProductGatewaySchema } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';
import { uuidLoose } from '@/validation/api-schemas';

/**
 * PATCH /api/catalog/products/[productId] — actualizar fila LOCAL.
 * La puerta verifica la fila (RLS oculta tiendas ajenas) + membresía,
 * ejecuta el UPDATE con JWT del usuario y registra la auditoría de precios
 * con valores ANTES/DESPUÉS reales (antes el cliente leía tras el update).
 * Devuelve store_id/fc_auto_enabled/valores previos para el recálculo FC.
 */
async function patchHandler(
  request: NextRequest,
  session: AuthenticatedSession,
  productId: string,
) {
  try {
    const parsedId = uuidLoose.safeParse(productId);
    if (!parsedId.success) {
      return NextResponse.json({ error: 'productId inválido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-product:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = updateProductGatewaySchema.safeParse(body);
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
    const result = await updateProduct(productosCtx(session), productId, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

/**
 * DELETE /api/catalog/products/[productId] — RPC certificada
 * managed_delete_product (pre-chequeos FK, auditoría, has_store_access).
 */
async function deleteHandler(
  request: NextRequest,
  session: AuthenticatedSession,
  productId: string,
) {
  try {
    const parsedId = uuidLoose.safeParse(productId);
    if (!parsedId.success) {
      return NextResponse.json({ error: 'productId inválido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-product:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const result = await deleteProduct(productosCtx(session), productId);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ productId: string }> };

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const { productId } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => patchHandler(r, s, productId) as any) as any),
    'PATCH /api/catalog/products/[productId]',
  )(req);
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const { productId } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => deleteHandler(r, s, productId) as any) as any),
    'DELETE /api/catalog/products/[productId]',
  )(req);
}

export const dynamic = 'force-dynamic';
