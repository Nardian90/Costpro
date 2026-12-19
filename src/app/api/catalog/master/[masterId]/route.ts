import { NextRequest, NextResponse } from 'next/server';
import { withAuth, withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, getMasterIdentity, updateMasterIdentity, type MasterChangesInput } from '@/server/productos/maestro';
import { productosErrorResponse } from '@/server/productos/http';
import { uuidLoose } from '@/validation/api-schemas';

/** GET /api/catalog/master/[m[masterId] — identidad compartida del maestro. */
async function getHandler(
  request: NextRequest,
  session: AuthenticatedSession,
  masterId: string,
) {
  try {
    const parsedId = uuidLoose.safeParse(masterId);
    if (!parsedId.success) {
      return NextResponse.json({ error: 'masterId inválido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const identity = await getMasterIdentity(maestroCtx(session), masterId);
    return NextResponse.json({ identity });
  } catch (e) {
    return productosErrorResponse(e);
  }
}

/**
 * PATCH /api/catalog/master/[m[masterId] — aplicar cambios de identidad (gobernador).
 * Acepta JSON {originStoreId?, changes} o FormData (file + changes JSON):
 * la imagen se sube PRIMERO (master-<id>-<uuid>) y se aplica TODO en UNA
 * llamada RPC update_master_product; si la RPC falla, el archivo subido se
 * elimina (misma compensación que la UI actual).
 */
async function patchHandler(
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
    const { allowed } = await rateLimit(`catalog-master:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const contentType = request.headers.get('content-type') || '';
    let originStoreId: string | null | undefined;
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
      originStoreId = rawOrigin ? String(rawOrigin) : null;
      const maybeFile = form.get('file');
      file = maybeFile instanceof File ? maybeFile : null;
      const rawNaming = form.get('naming');
      namingOverride = rawNaming === 'linked-product' ? 'linked-product' : 'master';
    } else {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== 'object' || !('changes' in body)) {
        return NextResponse.json({ error: 'changes es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
      }
      originStoreId = (body as { originStoreId?: string | null }).originStoreId ?? null;
      changes = (body as { changes: MasterChangesInput }).changes;
    }

    const result = await updateMasterIdentity(maestroCtx(session), masterId, {
      originStoreId,
      changes,
      file,
      naming: namingOverride,
    });
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ masterId: string }> };

export async function GET(req: NextRequest, ctx: RouteContext) {
  const { masterId } = await ctx.params;
  return withTracing(
    withStoreAccess((r: NextRequest, s: AuthenticatedSession) => getHandler(r, s, masterId) as any) as any,
    'GET /api/catalog/master/[m[masterId]',
  )(req);
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const { masterId } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => patchHandler(r, s, masterId) as any) as any),
    'PATCH /api/catalog/master/[m[masterId]',
  )(req);
}

export const dynamic = 'force-dynamic';
