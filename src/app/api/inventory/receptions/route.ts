/**
 * REC-2 MM-R7: Endpoint POST /api/inventory/receptions
 *
 * Recibe recepciones encoladas offline por el SyncEngine y las procesa.
 * El SyncEngine mapea 'reception' → este endpoint (ver sync-engine.ts:148).
 *
 * Flujo:
 * 1. Auth: requiere sesión válida + membresía en la tienda.
 * 2. Body: params del registerReceptionParamsSchema (validado con Zod).
 * 3. Llama a la RPC `register_reception` con el auth client.
 * 4. Retorna el receipt_id generado.
 *
 * Si la RPC falla, retorna 500 con detalle para que el SyncEngine mantenga
 * el item en cola y reintente más tarde.
 */
import { isAdminLevel } from '@/lib/roles';
import { withSecurity } from '@/lib/with-security';
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseAuthClient } from "@/lib/supabaseClient";
import { rateLimit } from "@/lib/rate-limit";
import { withStoreAccess, AuthenticatedSession } from "@/lib/auth-middleware";
import { withTracing } from "@/lib/observability";
import { registerReceptionParamsSchema } from "@/validation/schemas";
// CP-BRA-R06 (CP-BRA-R06-FINAL-CERTIFICATION-001): política de autorización
// de CREACIÓN de recepciones — encargado con membresía activa o superadmin.
import { sessionCanCreateReception } from "@/lib/reception-authorization";
// F-21: validar tasa_cambio_recepcion antes de llamar a la RPC
import { validateReceiptItemsTasa } from "@/lib/receipt-items-validation";
// MISIÓN POLÍTICA TEMPORAL (2026-10-18): revalidación server-side del tope
// superior de la fecha de recepción (día de negocio America/Havana). El gate
// BD validate_operation_date (dentro del RPC) aplica el piso histórico de
// 6 meses; aquí se aplica el tope estricto HOY → 422 accionable.
import { checkNotFutureOperationDate } from "@/lib/pos/operation-date";
// ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — puerta de datos del dominio
import { recepcionesCtx, listReceipts } from "@/server/recepciones/service";
import { recepcionesErrorResponse } from "@/server/recepciones/http";

async function postHandler(request: NextRequest, session: AuthenticatedSession) {
  const clientId = session.user.id;
  const { allowed } = await rateLimit(`inventory-receptions:${clientId}`);
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Bad Request", message: "JSON inválido" },
      { status: 400 }
    );
  }

  // Validar con Zod
  const parseResult = registerReceptionParamsSchema.safeParse(body);
  if (!parseResult.success) {
    return NextResponse.json(
      {
        error: "Validation Error",
        message: "Parámetros inválidos",
        details: parseResult.error.issues,
      },
      { status: 400 }
    );
  }

  const params = parseResult.data;

  // ─── MISIÓN POLÍTICA TEMPORAL (2026-10-18): tope HOY Habana ───
  // La recepción no puede llevar fecha futura. El input nativo de la UI
  // tenía su tope en fecha UTC del navegador (se adelantaba tras las 20:00
  // Habana) y el gate BD permitía hoy+1 — una recepción «de mañana»
  // envenenaba get_global_max_operation_date y bloqueaba la tienda entera.
  const dateCheck = checkNotFutureOperationDate(params.p_reception_date);
  if (!dateCheck.ok) {
    return NextResponse.json(
      {
        error: "Fecha de recepción no admisible",
        message: dateCheck.error,
        code: "ERR_FUTURE_OPERATION_DATE",
      },
      { status: 422 }
    );
  }

  const authClient = getSupabaseAuthClient(session.token);
  if (!authClient) {
    return NextResponse.json(
      { error: "Unauthorized", message: "Sesión no válida" },
      { status: 401 }
    );
  }

  // F-21: validar que ningún item tenga tasa=1.0 (o <=1.5) con moneda no-CUP.
  // Esto evita costeos absurdos cuando falla el auto-fill de tasa.
  const tasaValidation = validateReceiptItemsTasa(params.p_items);
  if (!tasaValidation.valid) {
    return NextResponse.json(
      {
        error: tasaValidation.error,
        message: tasaValidation.details,
        code: 'ERR_F21_TASA_INVALIDA',
      },
      { status: 400 }
    );
  }

  // Verificar que el usuario tiene acceso a la tienda (RLS lo valida, pero doble check)
  const { data: membership, error: membErr } = await authClient
    .from('user_store_memberships')
    .select('store_id')
    .eq('store_id', params.p_store_id)
    .eq('user_id', session.user.id)
    .maybeSingle();

  if (membErr || !membership) {
    // Si no es miembro, verificar si es admin (puede acceder a cualquier tienda)
    const { data: profile } = await authClient
      .from('profiles')
      .select('role')
      .eq('id', session.user.id)
      .single();

    // CP-ORG-001 ciclo 5: nivel administrativo transversal (admin|superadmin)
    if (profile?.role !== 'admin' && profile?.role !== 'superadmin') {
      return NextResponse.json(
        { error: "Forbidden", message: "No tienes acceso a esta tienda" },
        { status: 403 }
      );
    }
  }

  // CP-BRA-R06 (§0.1 — decisión del propietario): la CREACIÓN de recepciones
  // exige membresía ACTIVA con rol exacto 'encargado' en la tienda, o
  // superadministrador de plataforma. El acceso a la tienda con cualquier
  // otro rol (warehouse/almacenero, clerk/facturadora, usuario, manager,
  // admin de tienda o de plataforma) NO concede permiso de creación.
  // La BD re-verifica el mismo gate en register_reception (migración
  // 20261128120000): la política es idéntica en ambas barreras.
  if (!sessionCanCreateReception(session, params.p_store_id)) {
    return NextResponse.json(
      {
        error: "Forbidden",
        message: "La creación de recepciones requiere rol encargado con membresía activa en la tienda (o superadministrador de plataforma)",
        code: "ERR_FORBIDDEN_ROLE",
      },
      { status: 403 }
    );
  }

  // Llamar a la RPC register_reception
  // PR-2 C6: enviar los 7 args explícitos a la firma C (register_reception 7-param TIMESTAMPTZ).
  // p_user_id se toma de la sesión del servidor (no del body del cliente) para evitar
  // suplantación de identidad. p_po_id se pasa tal cual del body (puede ser null).
  const { data: receiptId, error: rpcErr } = await authClient.rpc(
    'register_reception',
    {
      p_store_id: params.p_store_id,
      p_supplier: params.p_supplier,
      p_reception_date: params.p_reception_date,
      p_invoice_number: params.p_invoice_number,
      p_items: params.p_items,
      p_user_id: session.user.id,
      p_po_id: params.p_po_id,
      // MISIÓN CLASIFICADOR MAESTRO (FASE 4): snapshot de identificación del
      // proveedor (receipts.supplier_code/address/phone/tax_id).
      p_supplier_code: params.p_supplier_code ?? null,
      p_supplier_address: params.p_supplier_address ?? null,
      p_supplier_phone: params.p_supplier_phone ?? null,
      p_supplier_tax_id: params.p_supplier_tax_id ?? null,
    }
  );

  if (rpcErr) {
    console.error('[receptions/route] RPC error:', rpcErr);
    const msg = rpcErr.message || '';
    // MISIÓN POLÍTICA TEMPORAL: los rechazos del gate canónico de fechas son
    // 422 accionables (antes caían a 500 con texto crudo del motor SQL).
    if (msg.includes('ERR_FUTURE_DATED_DOCUMENT')) {
      return NextResponse.json(
        { error: "Fecha de recepción no admisible", message: msg, code: "ERR_FUTURE_DATED_DOCUMENT" },
        { status: 422 }
      );
    }
    if (msg.includes('ERR_BACKDATED_DOCUMENT')) {
      return NextResponse.json(
        { error: "Fecha de recepción no admisible", message: msg, code: "ERR_BACKDATED_DOCUMENT" },
        { status: 422 }
      );
    }
    return NextResponse.json(
      {
        error: "RPC Error",
        message: rpcErr.message,
        code: rpcErr.code,
      },
      { status: 500 }
    );
  }

  return NextResponse.json(
    { id: receiptId, success: true },
    { status: 201 }
  );
}

/**
 * GET /api/inventory/receptions?storeId=...
 *
 * ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001 — consulta del listado a través de la
 * puerta de datos del dominio (listReceipts). Adaptador delgado: withStoreAccess
 * determina el contexto de tienda autorizado en servidor; la puerta aplica el
 * filtro de tienda + RLS (JWT del usuario) y devuelve las mismas columnas y
 * orden del flujo histórico (tope 200, created_at desc).
 */
async function getHandler(request: NextRequest, session: AuthenticatedSession) {
  try {
    const storeId = request.nextUrl.searchParams.get('storeId')
      || request.nextUrl.searchParams.get('store_id')
      || '';
    if (!storeId) {
      return NextResponse.json({ error: 'storeId es requerido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const receipts = await listReceipts(recepcionesCtx(session), { storeId });
    return NextResponse.json({ receipts });
  } catch (e) {
    return recepcionesErrorResponse(e);
  }
}

export const POST = withTracing(withStoreAccess(withSecurity(postHandler)) as any, 'POST /api/inventory/receptions');
export const GET = withTracing(withStoreAccess(getHandler) as any, 'GET /api/inventory/receptions');
