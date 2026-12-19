import { NextRequest, NextResponse } from 'next/server';
import { withAuth, withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta de escritura del Catálogo
// (mutaciones por-recurso: withAuth + autorización contra la tienda REAL del
//  recurso en el servicio — loadProductRow/RLS + assertStoreAccess; el cliente
//  NO provee storeId para estas operaciones)
import { productosCtx, uploadProductImage, deleteProductImage } from '@/server/productos/service';
import { productosErrorResponse } from '@/server/productos/http';
import { uuidLoose } from '@/validation/api-schemas';

/**
 * POST /api/catalog/products/[productId]/image (FormData: file)
 *
 * Mismo flujo compensado que catalogService.uploadProductImage, ahora
 * server-side: upload storage (nombre inmutable UUID) → si la fila está
 * vinculada a un maestro, RPC update_master_product (imagen compartida,
 * solo gobernador) → UPDATE products.image_url → GC del archivo anterior
 * solo si ninguna referencia viva lo usa.
 */
async function postHandler(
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
    const { allowed } = await rateLimit(`catalog-product-image:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'file es requerido (FormData)', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const result = await uploadProductImage(productosCtx(session), productId, file);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

/**
 * DELETE /api/catalog/products/[productId]/image — null primero, storage
 * después (misma semántica compensada; idempotente sin imagen).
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
    const { allowed } = await rateLimit(`catalog-product-image:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const result = await deleteProductImage(productosCtx(session), productId);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ productId: string }> };

export async function POST(req: NextRequest, ctx: RouteContext) {
  const { productId } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => postHandler(r, s, productId) as any) as any),
    'POST /api/catalog/products/[productId]/image',
  )(req);
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const { productId } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => deleteHandler(r, s, productId) as any) as any),
    'DELETE /api/catalog/products/[productId]/image',
  )(req);
}

export const dynamic = 'force-dynamic';
