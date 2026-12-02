import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
import { invalidateCacheForStore } from '@/app/api/inventory/costeo-dinamico/route';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — la lógica vive en la puerta de datos
// del dominio (backfillTasas); esta ruta es un adaptador delgado.
import { recepcionesCtx, backfillTasas } from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-CLOSURE-001: validación de borde con el
// contrato zod ÚNICO de la puerta (el servicio re-valida — defensa en
// profundidad).
import { backfillTasasSchema } from '@/server/recepciones/contracts';

export const runtime = 'nodejs';

/**
 * POST /api/inventory/receptions/backfill-tasas
 *
 * Backfill masivo: asigna moneda + tasa a las líneas de recepciones
 * PENDIENTES en un rango de fecha que todavía tienen tasa=1.0 (CUP).
 *
 * CP-RECEIPT-INTEGRITY-001: guard de estado (solo receipts.status='pending')
 * y consistencia de cabecera — cada mutación se delega a la RPC canónica
 * update_receipt_item_tasa (guard de estado revalidado + auditoría dual +
 * recálculo de receipts.total_cost).
 *
 * Autorización (puerta): rol admin/manager + acceso a la tienda.
 *
 * Body: { store_id, date_from?, date_to?, moneda, tasa, motivo? }
 */
async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  // Validación de borde con el contrato de la puerta (400 ERR_VALIDATION;
  // el servicio re-valida internamente).
  const parsed = backfillTasasSchema.safeParse(body);
  if (!parsed.success) {
    return recepcionesErrorResponse(parsed.error);
  }

  try {
    const result = await backfillTasas(recepcionesCtx(session), parsed.data);

    // Invalidar cache del costeo dinámico de la tienda afectada
    invalidateCacheForStore(parsed.data.store_id);

    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const POST = withTracing(
  withAuth(withSecurity(postHandler, {
    rateLimitKey: 'receptions:backfill-tasas',
    maxRequests: 10,
  })) as any,
  'POST /api/inventory/receptions/backfill-tasas',
);
