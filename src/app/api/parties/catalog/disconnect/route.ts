/**
 * POST /api/parties/catalog/disconnect — desconectar tienda del clasificador
 * (gobernador; NO borra datos). PILOT-009 Línea B. Ruta delgada → service
 * (JWT de sesión → disconnect_party_catalog).
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { disconnectPartyCatalogSchema } from '@/server/parties/contracts';
import { partiesCtx, disconnectPartyCatalog, partiesErrorResponse } from '@/server/parties/service';

async function postHandler(req: NextRequest, session: any) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const { allowed } = await rateLimit(`parties-catalog:${session.user.id}`, { windowMs: 60_000, maxRequests: 10 });
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_DATA' }, { status: 400 });
  }
  const parsed = disconnectPartyCatalogSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'INVALID_DATA', message: 'Datos inválidos', details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
      { status: 400 },
    );
  }
  try {
    const result = await disconnectPartyCatalog(partiesCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return partiesErrorResponse(e);
  }
}

export const POST = withTracing(
  withAuth(postHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'POST /api/parties/catalog/disconnect',
);
