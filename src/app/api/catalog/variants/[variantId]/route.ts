import { NextRequest, NextResponse } from 'next/server';
import { withAuth, withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta de escritura del Catálogo
// (mutaciones por-recurso: withAuth + autorización contra la tienda REAL del
//  recurso en el servicio — loadProductRow/RLS + assertStoreAccess; el cliente
//  NO provee storeId para estas operaciones)
import { productosCtx, updateVariant, deleteVariant } from '@/server/productos/service';
import { updateVariantGatewaySchema } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';
import { uuidLoose } from '@/validation/api-schemas';

/** PATCH /api/catalog/variants/[variantId] — actualizar variante (parcial). */
async function patchHandler(
  request: NextRequest,
  session: AuthenticatedSession,
  variantId: string,
) {
  try {
    const parsedId = uuidLoose.safeParse(variantId);
    if (!parsedId.success) {
      return NextResponse.json({ error: 'variantId inválido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-variants:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = updateVariantGatewaySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`) },
        { status: 400 },
      );
    }
    const result = await updateVariant(productosCtx(session), variantId, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

/** DELETE /api/catalog/variants/[variantId] — eliminar variante. */
async function deleteHandler(
  request: NextRequest,
  session: AuthenticatedSession,
  variantId: string,
) {
  try {
    const parsedId = uuidLoose.safeParse(variantId);
    if (!parsedId.success) {
      return NextResponse.json({ error: 'variantId inválido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-variants:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const result = await deleteVariant(productosCtx(session), variantId);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ variantId: string }> };

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const { variantId } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => patchHandler(r, s, variantId) as any) as any),
    'PATCH /api/catalog/variants/[variantId]',
  )(req);
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const { variantId } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => deleteHandler(r, s, variantId) as any) as any),
    'DELETE /api/catalog/variants/[variantId]',
  )(req);
}

export const dynamic = 'force-dynamic';
