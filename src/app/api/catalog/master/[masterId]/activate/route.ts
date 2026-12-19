import { NextRequest, NextResponse } from 'next/server';
import { withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, activateMasterProduct } from '@/server/productos/maestro';
import { activateMasterSchema } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';
import { uuidLoose } from '@/validation/api-schemas';

/**
 * POST /api/catalog/master/[m[masterId]/activate — Body: { storeId, operational_class? }
 * Misma RPC transaccional activate_master_product (crea/corrige la fila
 * local en la MISMA transacción; ERR_MASTER_ARCHIVED si está archivado).
 */
async function postHandler(
  request: NextRequest,
  session: AuthenticatedSession,
  masterId: string,
) {
  try {
    const parsedId = uuidLoose.safeParse(masterId);
    if (!parsedId.success) {
      return NextResponse.json({ error: 'masterId inválido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-master-activate:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = activateMasterSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`) },
        { status: 400 },
      );
    }
    const result = await activateMasterProduct(maestroCtx(session), masterId, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ masterId: string }> };

export async function POST(req: NextRequest, ctx: RouteContext) {
  const { masterId } = await ctx.params;
  return withTracing(
    withStoreAccess(withSecurity((r: NextRequest, s: AuthenticatedSession) => postHandler(r, s, masterId) as any) as any),
    'POST /api/catalog/master/[m[masterId]/activate',
  )(req);
}

export const dynamic = 'force-dynamic';
