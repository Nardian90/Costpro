/**
 * GET /api/transfers?store_id=X&limit=20&page=1
 * POST /api/transfers — crear transferencia vía RPC create_transfer
 *
 * V2.4: Necesario para useDuplicateDocumentV2 (duplicación de transferencias).
 *
 * PILOT-009 (Línea A — 2026-12-08): esta ruta es la PUERTA ÚNICA de creación
 * de transferencias. Cambios:
 *  · `operation_date` opcional con la MISMA autoridad temporal existente:
 *    defensa `checkNotFutureOperationDate` (tope HOY estricto, igual que la
 *    ruta confirm) + el gate BD versionado `validate_operation_date` que la
 *    RPC create_transfer ejecuta SIEMPRE (piso 6 meses, reglas IANA 2026f).
 *    No se introduce ninguna regla nueva.
 *  · Autorización alineada al ESPEJO EXACTO de la RPC: `canViewStore`
 *    (≡ has_store_access_as: admin global O cualquier membresía activa).
 *    Antes canManageStore EXCLUÍA al rol warehouse — población REAL de la
 *    vista Transferencias (navigation: admin/manager/encargado/warehouse) —
 *    y divergía de la RPC certificada, que re-valida en cada ejecución.
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { canViewStore } from '@/lib/roles';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { createApiError } from '@/lib/api-errors';
import { logger } from '@/lib/logger';
import { z } from 'zod';
// V2.4.4: usar uuidRegex del proyecto (permisivo)
import { uuidRegex } from '@/validation/schemas';
// PILOT-009: misma defensa temporal que la ruta confirm (misión política
// temporal — el gate BD sigue siendo la autoridad dentro de la RPC).
import { checkNotFutureOperationDate } from '@/lib/pos/operation-date';

const createSchema = z.object({
  origin_store_id: z.string().regex(uuidRegex, 'origin_store_id inválido'),
  destination_store_id: z.string().regex(uuidRegex, 'destination_store_id inválido'),
  notes: z.string().max(500).optional(),
  // PILOT-009: fecha operativa opcional (ISO timestamptz). Si viene, se valida
  // parseable + no futura (tope HOY) ANTES de tocar la RPC; el gate BD
  // validate_operation_date aplica el piso de 6 meses y las reglas versionadas.
  operation_date: z.string().optional(),
  items: z.array(z.object({
    product_id: z.string().regex(uuidRegex, 'product_id inválido'),
    quantity: z.number().positive(),
    unit_cost: z.number().nonnegative(),
  })).min(1),
}).strict(); // PILOT-009: .strict() — identidad/tenant/fecha forjados en el body → 400 (nunca se ignoran silenciosamente)

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const url = new URL(req.url);
  const storeId = url.searchParams.get('store_id');
  if (!storeId) return NextResponse.json(createApiError('BAD_REQUEST'), { status: 400 });
  // PILOT-009: espejo de la lectura RLS histórica (cualquier miembro activo).
  if (!canViewStore(session.user, storeId)) return NextResponse.json(createApiError('FORBIDDEN'), { status: 403 });

  const { getSupabaseAdminSafe } = await import('@/lib/supabase-admin');
  const supabase = getSupabaseAdminSafe();
  if (!supabase) return NextResponse.json(createApiError('CONFIG_ERROR'), { status: 500 });

  const page = Number(url.searchParams.get('page') || 1);
  const limit = Math.min(Number(url.searchParams.get('limit') || 20), 100);
  const from = (page - 1) * limit;

  const { data, error, count } = await supabase
    .from('transfers')
    .select('*, items:transfer_items(*)', { count: 'exact' })
    .or(`origin_store_id.eq.${storeId},destination_store_id.eq.${storeId}`)
    .order('created_at', { ascending: false })
    .range(from, from + limit - 1);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data, pagination: { page, limit, total: count ?? 0 } });
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) return NextResponse.json(createApiError('INVALID_ORIGIN'), { status: 403 });
  const { allowed } = await rateLimit(`transfers:${session.user.id}`, { windowMs: 60_000, maxRequests: 10 });
  if (!allowed) return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });

  // V2.4.4: try/catch para body inválido
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(createApiError('INVALID_DATA'), { status: 400 });
  }

  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ...createApiError('INVALID_DATA'), details: parsed.error.format() }, { status: 400 });

  // PILOT-009 (Línea A): espejo EXACTO de has_store_access_as — la RPC
  // create_transfer re-valida ambas tiendas en servidor (última barrera).
  if (!canViewStore(session.user, parsed.data.origin_store_id)) {
    return NextResponse.json(createApiError('FORBIDDEN'), { status: 403 });
  }
  // el usuario debe tener acceso también al destino para evitar transferencias
  // cross-tenant no autorizadas
  if (!canViewStore(session.user, parsed.data.destination_store_id)) {
    return NextResponse.json(createApiError('FORBIDDEN'), { status: 403 });
  }
  if (parsed.data.origin_store_id === parsed.data.destination_store_id) {
    return NextResponse.json({ error: 'Origin y destino deben ser diferentes' }, { status: 400 });
  }

  // PILOT-009: validación temporal de defensa (misma que la ruta confirm).
  // El gate BD validate_operation_date (dentro de la RPC) es la autoridad
  // canónica: piso 6 meses + tope HOY estricto con reglas versionadas.
  let operationDateIso: string | null = null;
  if (parsed.data.operation_date) {
    const parsedDate = new Date(parsed.data.operation_date);
    if (Number.isNaN(parsedDate.getTime())) {
      return NextResponse.json({
        error: 'La fecha de operación enviada no es una fecha válida.',
        code: 'ERR_INVALID_OPERATION_DATE',
      }, { status: 422 });
    }
    const dateCheck = checkNotFutureOperationDate(parsed.data.operation_date);
    if (!dateCheck.ok) {
      return NextResponse.json({ error: dateCheck.error, code: 'ERR_FUTURE_OPERATION_DATE' }, { status: 422 });
    }
    operationDateIso = parsedDate.toISOString();
  }

  const { getSupabaseAdminSafe } = await import('@/lib/supabase-admin');
  const supabase = getSupabaseAdminSafe();
  if (!supabase) return NextResponse.json(createApiError('CONFIG_ERROR'), { status: 500 });

  // H3 FIX: usar create_transfer RPC (no INSERT directo) — garantiza BOLA + audit + validation
  const { data: transferId, error: rpcError } = await supabase.rpc('create_transfer', {
    p_origin_store_id: parsed.data.origin_store_id,
    p_destination_store_id: parsed.data.destination_store_id,
    p_items: parsed.data.items.map(i => ({
      product_id: i.product_id,
      quantity: i.quantity,
      unit_cost: i.unit_cost, // la RPC ignora esto y usa cost_average server-side
    })),
    p_notes: parsed.data.notes || null,
    // PILOT-009: fecha operativa validada arriba; la RPC ejecuta el gate BD.
    p_operation_date: operationDateIso,
    p_user_id: session.user.id,
  });

  if (rpcError) {
    logger.error('DATABASE', 'CREATE_TRANSFER_FAILED', { error: rpcError.message });
    const msg = rpcError.message || '';
    let status = 500;
    if (msg.includes('ERR_UNAUTHORIZED')) status = 403;
    else if (msg.includes('ERR_PRODUCT_NOT_IN_STORE') || msg.includes('ERR_PRODUCT_NOT_FOUND')) status = 400;
    // PILOT-009: rechazos del gate temporal canónico (misma traducción que confirm)
    else if (msg.includes('ERR_FUTURE_DATED_DOCUMENT') || msg.includes('ERR_BACKDATED_DOCUMENT')) status = 422;
    return NextResponse.json({ error: msg }, { status });
  }

  logger.info('DATABASE', 'TRANSFER_CREATED', {
    originStoreId: parsed.data.origin_store_id,
    destStoreId: parsed.data.destination_store_id,
    userId: session.user.id,
    transferId,
  });
  // FIX-ITER-13-HOT (2026-08-06): el RPC create_transfer retorna
  // { status, transfer_id, total_cost } — NO un UUID directo.
  // Extraer transfer_id del objeto jsonb.
  const transferIdStr = (() => {
    if (typeof transferId === 'string') return transferId;
    if (transferId && typeof transferId === 'object') {
      const obj = transferId as Record<string, unknown>;
      if (typeof obj.transfer_id === 'string') return obj.transfer_id;
      if (typeof obj.id === 'string') return obj.id;
    }
    return String(transferId ?? '');
  })();
  return NextResponse.json({
    id: transferIdStr,
    transfer_id: transferIdStr,
    status: 'PENDIENTE',
    transfer_number: transferIdStr.slice(0, 8) || '',
  });
}

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/transfers');
export const POST = withTracing(withAuth(postHandler) as any, 'POST /api/transfers');
