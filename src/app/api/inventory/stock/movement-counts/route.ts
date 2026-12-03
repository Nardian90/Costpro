import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — puerta de datos del dominio Inventario
import { inventarioCtx, countMovementsByGroup } from '@/server/inventario/service';
import { inventarioErrorResponse } from '@/server/inventario/http';

/**
 * GET /api/inventory/stock/movement-counts?storeId=&dateFrom=&dateTo=&productId=&groups=
 *
 * ADNEGOCIO-ARCH-INVENTORY-PILOT-001 — contadores exactos por grupo de tipo
 * de movimiento (§13/§24). La UI declara sus grupos (ids de presentación de
 * GRUPOS_FILTRO_MOVIMIENTO + tipos internos reales) y la puerta ejecuta una
 * consulta head/count EXACTA por grupo con los filtros activos, igual que el
 * hook histórico pero desde el servidor con el JWT del usuario.
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const sp = request.nextUrl.searchParams;
    // groups=json — [{id, types}] (formato JSON por URL).
    const groupsParam = sp.get('groups') || '';
    let groups: Array<{ id: string; types: string[] }> = [];
    if (groupsParam) {
      try {
        const parsed = JSON.parse(groupsParam);
        if (Array.isArray(parsed)) groups = parsed;
      } catch {
        return NextResponse.json(
          { error: 'groups debe ser JSON válido', code: 'ERR_VALIDATION' },
          { status: 400 },
        );
      }
    }
    if (groups.length === 0) {
      return NextResponse.json(
        { error: 'groups es requerido (JSON [{id, types}])', code: 'ERR_VALIDATION' },
        { status: 400 },
      );
    }
    const result = await countMovementsByGroup(inventarioCtx(session), {
      storeId: sp.get('storeId') || sp.get('store_id'),
      dateFrom: sp.get('dateFrom') ?? undefined,
      dateTo: sp.get('dateTo') ?? undefined,
      productId: sp.get('productId'),
      groups,
    });
    return NextResponse.json(result);
  } catch (e) {
    return inventarioErrorResponse(e);
  }
}

export const GET = withTracing(
  withAuth(getHandler) as any,
  'GET /api/inventory/stock/movement-counts',
);
