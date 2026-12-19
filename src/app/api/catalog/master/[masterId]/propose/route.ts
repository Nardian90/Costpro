import { NextRequest, NextResponse } from 'next/server';
import { withAuth, withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, proposeMasterIdentity, type MasterChangesInput } from '@/server/productos/maestro';
import { productosErrorResponse } from '@/server/productos/http';
import { uuidLoose } from '@/validation/api-schemas';

/**
 * POST /api/catalog/master/[m[masterId]/propose — proponer cambios de identidad
 * (miembro de tienda conectada; queda pendiente de aprobación del gobernador).
 * Acepta JSON {originStoreId, changes} o FormData (file + changes JSON) con
 * la misma compensación de imagen que PATCH.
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
    const { allowed } = await rateLimit(`catalog-master-propose:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const contentType = request.headers.get('content-type') || '';
    let originStoreId: string;
    let changes: MasterChangesInput;
    let file: File | null = null;
    let namingOverride: 'master' | 'linked-product' = 'master';

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData().catch(() => null);
      if (!form) {
        return NextResponse.json({ error: 'FormData inválido', code: 'ERR_VALIDATION' }, { status: 400 });
      }
      const rawChanges = form.get('changes');
      let parsedChanges: unknown = {};
      try { parsedChanges = rawChanges ? JSON.parse(String(rawChanges)) : {}; } catch { parsedChanges = null; }
      if (parsedChanges === null || typeof parsedChanges !== 'object') {
        return NextResponse.json({ error: 'changes debe ser JSON válido', code: 'ERR_VALIDATION' }, { status: 400 });
      }
      changes = parsedChanges as MasterChangesInput;
      const rawOrigin = form.get('originStoreId');
      if (!rawOrigin) {
        return NextResponse.json({ error: 'originStoreId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
      }
      originStoreId = String(rawOrigin);
      const maybeFile = form.get('file');
      file = maybeFile instanceof File ? maybeFile : null;
      const rawNaming = form.get('naming');
      namingOverride = rawNaming === 'linked-product' ? 'linked-product' : 'master';
    } else {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== 'object' || !('originStoreId' in body) || !('changes' in body)) {
        return NextResponse.json({ error: 'originStoreId y changes son requeridos', code: 'ERR_VALIDATION' }, { status: 400 });
      }
      originStoreId = (body as { originStoreId: string }).originStoreId;
      changes = (body as { changes: MasterChangesInput }).changes;
    }

    const result = await proposeMasterIdentity(maestroCtx(session), masterId, {
      originStoreId,
      changes,
      file,
      naming: namingOverride,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ masterId: string }> };

export async function POST(req: NextRequest, ctx: RouteContext) {
  const { masterId } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => postHandler(r, s, masterId) as any) as any),
    'POST /api/catalog/master/[m[masterId]/propose',
  )(req);
}

export const dynamic = 'force-dynamic';
