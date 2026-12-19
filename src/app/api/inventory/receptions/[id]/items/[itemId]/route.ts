import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { withSecurity } from '@/lib/with-security';
// F4-GAP1: Import cache invalidation
import { invalidateCacheForStore } from '@/app/api/inventory/costeo-dinamico/route';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — la lógica vive en la puerta de datos
// del dominio; esta ruta es un adaptador delgado.
import { recepcionesCtx, updateReceiptItemTasa } from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-CLOSURE-001: validación de borde con el
// contrato zod ÚNICO de la puerta (el servicio re-valida — defensa en
// profundidad).
import { updateReceiptItemTasaSchema } from '@/server/recepciones/contracts';

/**
 * PATCH /api/inventory/receptions/[id]/items/[itemId]
 *
 * Actualiza la moneda y/o tasa de cambio de un item de recepción delegando
 * en la RPC canónica `update_receipt_item_tasa` (CP-RECEIPT-INTEGRITY-001).
 *
 * La RPC aporta el servicio completo — guard de estado (solo 'pending'
 * editable; 'voided'/'reversed'/'active' → ERR_NOT_EDITABLE /
 * ERR_ALREADY_VOIDED), autorización CP-BRA-R06 (creador con membresía
 * activa o superadmin, con auth.uid() del JWT — ya NO vía p_user_id
 * confiado del cuerpo), validación F-21, auditoría dual (receipt_tasa_audit
 * + audit_logs) y recálculo atómico del total de cabecera.
 *
 * La tasa de cambio de una recepción confirmada queda bloqueada TAMBIÉN
 * aquí (misión FASE 7: la restricción no depende de la interfaz).
 *
 * Body: { moneda_recepcion?, tasa_cambio_recepcion?, motivo? }
 */

function extractIdsFromUrl(req: NextRequest): { receiptId: string | null; itemId: string | null } {
  const parts = new URL(req.url).pathname.split('/');
  return {
    receiptId: parts[parts.indexOf('receptions') + 1] ?? null,
    itemId: parts[parts.indexOf('items') + 1] ?? null,
  };
}

async function patchHandler(req: NextRequest, session: AuthenticatedSession) {
  const { receiptId, itemId } = extractIdsFromUrl(req);
  if (!receiptId || !itemId) {
    return NextResponse.json({ error: 'Receipt ID e Item ID son requeridos' }, { status: 400 });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  // Validación de borde con el contrato de la puerta (400 ERR_VALIDATION;
  // el servicio re-valida internamente). El schema es passthrough.
  const parsed = updateReceiptItemTasaSchema.safeParse(body);
  if (!parsed.success) {
    return recepcionesErrorResponse(parsed.error);
  }

  try {
    const result = await updateReceiptItemTasa(recepcionesCtx(session), receiptId, itemId, parsed.data);

    // F4-GAP1: invalidar cache del costeo dinámico tras el cambio de tasa
    // (store resuelto en servidor por la propia operación de la puerta).
    const storeId = (result as { store_id?: string }).store_id;
    if (storeId) {
      invalidateCacheForStore(storeId);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const PATCH = withTracing(withAuth(withSecurity(patchHandler, { rateLimitKey: 'recep-items', maxRequests: 30 })) as any, 'PATCH /api/inventory/receptions/[id]/items/[itemId]');
