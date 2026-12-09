import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { recepcionesCtx, resolveImportRows } from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';
// PILOT-010 — contrato único de la puerta (Zod .strict(): campos ajenos → 400)
import { resolveImportRowsSchema } from '@/server/recepciones/contracts';

/**
 * POST /api/inventory/receptions/import-resolve
 *
 * PILOT-010 (ADNEGOCIO-ARCH-INVENTORY-PILOT-010) — resolución de filas del
 * importador de recepciones por la puerta del dominio. Antes el navegador
 * llamaba DIRECTO a la RPC `resolve_reception_import_rows` en 4 sitios
 * (useReceptionState ×3: activación manual de producto solo-maestro,
 * importador Excel→recepción, submit de items nuevos; ReceptionExpressMode
 * ×1: activación de maestro). Esa RPC ESCRIBE (alta/activación de filas
 * locales vinculadas al Catálogo Maestro) — ahora corre server-side.
 *
 * La RPC (escritor canónico, VOLATILE SECURITY DEFINER) re-valida con
 * auth.uid(): has_store_access_as, autorización de creación de maestros
 * (is_admin_check / has_store_role_as[admin,manager,encargado]) y
 * confirmaciones explícitas de reactivación global; audita con el actor
 * real. La puerta añade contrato .strict(), membresía (canViewStore ≡
 * has_store_access_as) y rate limit. Sin política nueva.
 *
 * Body: { storeId, rows: [{sku?, name, barcode?, quantity, unit_cost?,
 *        unit_of_measure?, sale_price?, price_currency?}],
 *        confirmReactivation?: string[] (SKUs confirmados) }
 * 200: { results, summary, catalog_connected } — respuesta EXACTA de la RPC
 * (la UI mapea índices/estados igual que con la llamada directa histórica).
 */
async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Cuerpo de solicitud inválido', code: 'ERR_VALIDATION' },
      { status: 400 },
    );
  }

  // Validación de borde con el contrato de la puerta (el servicio re-valida).
  const parsed = resolveImportRowsSchema.safeParse(body);
  if (!parsed.success) {
    return recepcionesErrorResponse(parsed.error);
  }

  try {
    const result = await resolveImportRows(recepcionesCtx(session), parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const POST = withTracing(
  withAuth(withSecurity(postHandler, {
    rateLimitKey: 'receptions:import-resolve',
    maxRequests: 30,
  })) as any,
  'POST /api/inventory/receptions/import-resolve',
);
