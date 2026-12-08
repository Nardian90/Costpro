/**
 * PATCH  /api/parties/[id] — edición con trazabilidad (PILOT-009 Línea B).
 * DELETE /api/parties/[id] — eliminación de tercero maestro (revisión de
 *                           seguridad A del encargo).
 *
 * Rutas delgadas sobre src/server/parties (service):
 *  · PATCH: contrato Zod .strict() (changes limitado a la whitelist de
 *    fn_party_apply_changes) → JWT de sesión → update_master_party (audita
 *    cada campo en party_change_log con el actor real).
 *  · DELETE: verificación server-side COMPLETA antes de la ejecución con
 *    service_role — usuario (sesión), membresía (espejos canViewStore/
 *    canManageStore), tienda (tenant leído de la DB) y pertenencia del
 *    recurso (master_parties, nunca del cliente) — con las MISMAS funciones
 *    normativas de la RPC (is_catalog_governor / is_party_store_connected).
 *    El actor procede exclusivamente de session.user.id; la RPC re-valida
 *    todo (guard de historial incluido) y audita DELETE_MASTER_PARTY.
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { uuidRegex } from '@/validation/schemas';
import { updateMasterPartySchema, deleteMasterPartySchema } from '@/server/parties/contracts';
import {
  partiesCtx,
  updateMasterParty,
  deleteMasterParty,
  partiesErrorResponse,
} from '@/server/parties/service';

function extractPartyId(req: NextRequest): string | null {
  const url = new URL(req.url);
  const partyId = url.pathname.split('/').filter(Boolean).pop();
  return partyId && uuidRegex.test(partyId) ? partyId : null;
}

async function parseBody(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

async function patchHandler(req: NextRequest, session: any) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const { allowed } = await rateLimit(`parties:${session.user.id}`, { windowMs: 60_000, maxRequests: 30 });
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }
  const partyId = extractPartyId(req);
  if (!partyId) {
    return NextResponse.json({ error: 'INVALID_DATA', message: 'ID de tercero inválido' }, { status: 400 });
  }
  const parsed = updateMasterPartySchema.safeParse(await parseBody(req));
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'INVALID_DATA', message: 'Datos inválidos', details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
      { status: 400 },
    );
  }
  try {
    const result = await updateMasterParty(partiesCtx(session), partyId, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return partiesErrorResponse(e);
  }
}

async function deleteHandler(req: NextRequest, session: any) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  // Rate limit ajustado: la eliminación es una operación sensible y poco
  // frecuente — tope bajo por usuario.
  const { allowed } = await rateLimit(`parties-delete:${session.user.id}`, { windowMs: 60_000, maxRequests: 10 });
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }
  const partyId = extractPartyId(req);
  if (!partyId) {
    return NextResponse.json({ error: 'INVALID_DATA', message: 'ID de tercero inválido' }, { status: 400 });
  }
  const parsed = deleteMasterPartySchema.safeParse(await parseBody(req));
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'INVALID_DATA', message: 'Datos inválidos', details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
      { status: 400 },
    );
  }
  try {
    const result = await deleteMasterParty(partiesCtx(session), partyId, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return partiesErrorResponse(e);
  }
}

export const PATCH = withTracing(
  withAuth(patchHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'PATCH /api/parties/[id]',
);

export const DELETE = withTracing(
  withAuth(deleteHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'DELETE /api/parties/[id]',
);
