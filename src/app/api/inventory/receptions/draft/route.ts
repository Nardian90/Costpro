import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { withSecurity } from '@/lib/with-security';
import { withTracing } from '@/lib/observability';
// MISIÓN POLÍTICA TEMPORAL (2026-10-18): tope HOY Habana revalidado en servidor
import { checkNotFutureOperationDate } from '@/lib/pos/operation-date';
import { recepcionesCtx, createReceiptDraft } from '@/server/recepciones/service';
import { recepcionesErrorResponse } from '@/server/recepciones/http';
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-CLOSURE-001: validación de borde con el
// contrato zod ÚNICO de la puerta (el servicio re-valida — defensa en
// profundidad; sin segunda biblioteca de validación).
import { createReceiptDraftSchema } from '@/server/recepciones/contracts';

/**
 * POST /api/inventory/receptions/draft
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — guarda una recepción como PENDIENTE
 * (borrador) por la puerta del dominio (createReceiptDraft). Puerto EXACTO
 * del flujo histórico client-side de useSavePendingReception, ahora
 * transaccional en servidor:
 *
 *  1. Gate CP-BRA-R06 (encargado con membresía activa o superadmin) —
 *     la BD re-verifica el mismo gate en los INSERT.
 *  2. Productos nuevos por el escritor canónico (códigos oficiales del
 *     Catálogo Maestro); fallback local solo para tiendas no conectadas.
 *  3. Validación F-21 de tasas + tope de fecha (política temporal).
 *  4. Cabecera 'pending' + líneas, con rollback de productos si algo falla.
 *  5. Auditoría server-side de la creación (auditService.logReceptionCreated).
 *
 * El inventario NO se afecta: confirmar es otra operación.
 *
 * Body: { storeId, supplier, invoiceNumber, receptionDate, items[], notes? }
 */
async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Cuerpo de solicitud inválido' }, { status: 400 });
  }

  // Tope HOY (día de negocio America/Havana) — mismo gate que el alta directa
  const receptionDate = typeof body.receptionDate === 'string' ? body.receptionDate : '';
  const dateCheck = checkNotFutureOperationDate(receptionDate);
  if (!dateCheck.ok) {
    return NextResponse.json(
      {
        error: 'Fecha de recepción no admisible',
        message: dateCheck.error,
        code: 'ERR_FUTURE_OPERATION_DATE',
      },
      { status: 422 },
    );
  }

  // Validación de borde con el contrato de la puerta (400 ERR_VALIDATION;
  // el servicio re-valida internamente).
  const parsed = createReceiptDraftSchema.safeParse(body);
  if (!parsed.success) {
    return recepcionesErrorResponse(parsed.error);
  }

  try {
    const result = await createReceiptDraft(recepcionesCtx(session), parsed.data);
    return NextResponse.json({ id: result.id, autoCreatedSkus: result.autoCreatedSkus, success: true }, { status: 201 });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const POST = withTracing(
  withAuth(withSecurity(postHandler, {
    rateLimitKey: 'receptions:draft',
    maxRequests: 20,
  })) as any,
  'POST /api/inventory/receptions/draft',
);
