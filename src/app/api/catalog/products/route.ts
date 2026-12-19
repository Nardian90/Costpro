import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta de escritura del Catálogo
import { productosCtx, createProduct } from '@/server/productos/service';
import { createProductGatewaySchema } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';

/**
 * POST /api/catalog/products
 * Body: contrato de useCreateProduct (store_id OBLIGATORIO).
 *
 * La puerta resuelve tenant_id DEL SERVIDOR (stores + RLS), valida con el
 * MISMO schema Zod del cliente y ejecuta el INSERT con el JWT del usuario
 * (RLS products_tenant_insert intacta). Devuelve el id creado (el flujo
 * anterior lo buscaba después por nombre).
 */
async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-products:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = createProductGatewaySchema.safeParse(body);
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
    const result = await createProduct(productosCtx(session), parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

export const POST = withTracing(
  withStoreAccess(withSecurity(postHandler)) as any,
  'POST /api/catalog/products',
);

export const dynamic = 'force-dynamic';
