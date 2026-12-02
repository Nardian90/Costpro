import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — la lógica vive en la puerta de datos
// del dominio (src/server/recepciones/service.ts); esta ruta es un adaptador.
import {
  recepcionesCtx,
  getReceipt,
  updateReceiptDraft,
  deleteReceiptDraft,
} from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-CLOSURE-001: validación de borde con el
// contrato zod ÚNICO de la puerta (el servicio re-valida — defensa en
// profundidad). El schema del PATCH es passthrough: no pierde campos.
import { updateReceiptDraftSchema } from '@/server/recepciones/contracts';

/**
 * PATCH /api/inventory/receptions/[id]
 *
 * Actualiza header + items de una recepción (borrador) — FIX R-1+R-2: una
 * sola operación atómica (antes: 2 llamadas separadas → estado parcial).
 *
 * CP-RECEIPT-INTEGRITY-001: guard de estado — los campos económicos/documentales
 * (supplier, referenceDoc, itemUpdates) de una recepción NO pendiente son
 * inmutables; solo `notes` es editable en documentos terminados.
 *
 * CP-RECEPCIONES-CATALOGO-MAESTRO-001 (fase 3): con newItems el guardado es
 * UNA transacción server-side vía save_pending_reception_changes (cabecera +
 * actualizaciones + altas atómicas por el escritor canónico).
 *
 * CP-SEC-004 (ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001): la auditoría de edición
 * de cabecera ahora es server-side (auditService.logReceptionUpdated desde la
 * puerta) — antes dependía de un hook del cliente que ya no se ejecutaba.
 *
 * Body: { supplier?, referenceDoc?, notes?, itemUpdates?, newItems? }
 */

function extractIdFromUrl(req: NextRequest): string | null {
  const match = req.nextUrl?.pathname?.match(/\/api\/inventory\/receptions\/([^/]+)/);
  return match?.[1] || null;
}

async function patchHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractIdFromUrl(req);
  if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo de solicitud inválido' }, { status: 400 });
  }

  // Validación de borde con el contrato de la puerta (400 ERR_VALIDATION;
  // el servicio re-valida internamente).
  const parsed = updateReceiptDraftSchema.safeParse(body);
  if (!parsed.success) {
    return recepcionesErrorResponse(parsed.error);
  }

  try {
    const result = await updateReceiptDraft(recepcionesCtx(session), id, parsed.data);

    const failedCount = Number((result as Record<string, unknown>).failed_count ?? 0);
    if (failedCount > 0) {
      return NextResponse.json({
        success: true,
        warning: `${failedCount} items no se encontraron`,
        updated_count: (result as Record<string, unknown>).updated_count,
        new_total: (result as Record<string, unknown>).new_total,
      });
    }
    const hasNewItems = Array.isArray((body as Record<string, unknown>)?.newItems)
      && ((body as Record<string, unknown>).newItems as unknown[]).length > 0;
    if (hasNewItems) {
      return NextResponse.json({
        success: true,
        updated_count: (result as Record<string, unknown>).updated_count,
        failed_count: (result as Record<string, unknown>).failed_count,
        added_count: (result as Record<string, unknown>).added_count,
        idempotent_skipped: (result as Record<string, unknown>).idempotent_skipped,
        added: (result as Record<string, unknown>).added ?? [],
        new_total: (result as Record<string, unknown>).new_total,
      });
    }
    return NextResponse.json({
      success: true,
      updated_count: (result as Record<string, unknown>).updated_count,
      new_total: (result as Record<string, unknown>).new_total,
    });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

/**
 * GET /api/inventory/receptions/[id]
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — cabecera + líneas de una recepción
 * por la puerta del dominio (getReceipt). La puerta verifica el acceso a la
 * tienda DEL DOCUMENTO (un id de otra tienda jamás se sirve) y lee bajo RLS.
 */
async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractIdFromUrl(req);
  if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 });
  try {
    const { receipt, items } = await getReceipt(recepcionesCtx(session), { receiptId: id });
    return NextResponse.json({ receipt, items });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

/**
 * DELETE /api/inventory/receptions/[id]
 *
 * Elimina DEFINITIVAMENTE un borrador (solo 'pending', sin efectos de
 * inventario) vía RPC delete_pending_reception (guard de estado + autorización
 * multitienda + auditoría en la propia transacción de BD).
 */
async function deleteHandler(req: NextRequest, session: AuthenticatedSession) {
  const id = extractIdFromUrl(req);
  if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 });
  try {
    await deleteReceiptDraft(recepcionesCtx(session), { receiptId: id });
    return NextResponse.json({ success: true });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const PATCH = withTracing(
  withAuth(withSecurity(patchHandler, {
    rateLimitKey: 'receptions:patch',
    maxRequests: 20,
  })) as any,
  'PATCH /api/inventory/receptions/[id]',
);

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/inventory/receptions/[id]');

export const DELETE = withTracing(
  withAuth(withSecurity(deleteHandler, {
    rateLimitKey: 'receptions:delete',
    maxRequests: 20,
  })) as any,
  'DELETE /api/inventory/receptions/[id]',
);
