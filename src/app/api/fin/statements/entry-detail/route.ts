/**
 * API CP-FIN — Detalle de un asiento contable (CP-FIN-SUBMAYOR-001, FASE 3).
 * GET /api/fin/statements/entry-detail?entry_id=...
 *
 * Encabezado (documento, evento, tienda, generación, regla que originó la
 * contabilización con versión/vigencia/snapshot), TODAS las partidas con
 * categoría y traza, comprobación de partida doble (Debe/Haber/diferencia/
 * equilibrado) y asientos relacionados del mismo documento y de la cadena
 * de reversión. Consulta de solo lectura: sin edición (las correcciones son
 * asientos compensatorios por diseño del motor).
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const { searchParams } = new URL(req.url);
  const entryId = searchParams.get('entry_id') ?? '';

  if (!UUID_RE.test(entryId)) {
    return NextResponse.json({ error: 'entry_id (uuid) es requerido' }, { status: 400 });
  }

  const admin = getSupabaseAdminSafe();
  if (!admin) {
    return NextResponse.json({ error: 'Servicio no disponible' }, { status: 503 });
  }

  const { data, error } = await admin.rpc('fin_get_entry_detail', {
    p_entry_id: entryId,
    p_user_id: session.user.id,
  });

  if (error) {
    const msg = error.message || '';
    return NextResponse.json(
      { error: msg },
      {
        status: msg.includes('ERR_UNAUTHORIZED')
          ? 403
          : msg.includes('ERR_NOT_FOUND')
            ? 404
            : 500,
      },
    );
  }
  return NextResponse.json(data);
}

export const GET = withAuth(getHandler);
