/**
 * POST /api/parties/[id]/activate — activar tercero compartido en la tienda
 * (PILOT-009 Línea B). Ruta delgada: contrato .strict() → service (JWT de
 * sesión → activate_master_party, que crea/vincula las filas locales).
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { uuidRegex } from '@/validation/schemas';
import { activateMasterPartySchema } from '@/server/parties/contracts';
import { partiesCtx, activateMasterParty, partiesErrorResponse } from '@/server/parties/service';

async function postHandler(req: NextRequest, session: any) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const { allowed } = await rateLimit(`parties:${session.user.id}`, { windowMs: 60_000, maxRequests: 30 });
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  const partyId = segments[segments.length - 2]; // penúltimo: [id]/activate
  if (!partyId || !uuidRegex.test(partyId)) {
    return NextResponse.json({ error: 'INVALID_DATA', message: 'ID de tercero inválido' }, { status: 400 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_DATA' }, { status: 400 });
  }
  const parsed = activateMasterPartySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'INVALID_DATA', message: 'Datos inválidos', details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
      { status: 400 },
    );
  }
  try {
    const result = await activateMasterParty(partiesCtx(session), partyId, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return partiesErrorResponse(e);
  }
}

export const POST = withTracing(
  withAuth(postHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'POST /api/parties/[id]/activate',
);
