import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthenticatedSession } from '@/lib/auth-middleware';
import { rateLimit } from '@/lib/rate-limit';
import { validateOrigin } from '@/lib/csrf';
import { withTracing } from '@/lib/observability';
import { getSupabaseAdminSafe as getSupabaseAdmin } from '@/lib/supabase-admin';
import { logger } from '@/lib/logger';
import { z } from 'zod';
import { uuidRegex } from '@/validation/schemas';

/**
 * MISIÓN CP-CASH-OPENING-001 — APERTURA DE TURNO por la vía autoritativa.
 *
 * El RPC `open_cash_shift` (v2.24.1, reemitido en 20261027000000; ACL
 * service_role-only) es la única apertura que calcula server-side:
 *   · el saldo esperado del LIBRO FÍSICO por moneda (get_cash_currency_summary
 *     — NUNCA el esperado canónico: un residuo de valoración no puede
 *     prellenarse como «Fondo Inicial de Efectivo»);
 *   · la diferencia documentada de apertura (contado − libro) con nota de
 *     causa OBLIGATORIA (≥ 10 caracteres) cuando difiere — jamás un ingreso
 *     o egreso automático;
 *   · la apertura canónica CUP (billetes CUP + billetes USD a la tasa vigente
 *     del servidor) como base del arqueo al cierre;
 *   · idempotencia (idempotency_registry) + un solo turno pendiente por
 *     tienda (índice único) + auditoría atómica (CASH_SHIFT_OPENED).
 *
 * La ruta reemplazó el INSERT directo client-side que calculaba todo en el
 * cliente SIN ninguna de esas garantías. Si el RPC no existe aún en el
 * esquema (entorno sin la migración aplicada), la MISMA ruta ejecuta el
 * INSERT legado SERVER-SIDE (F6d — ADNEGOCIO-GW-F6D-001): antes la
 * respuesta de degradación hacia que el NAVEGADOR insertara bajo RLS;
 * ahora la degradación vive íntegramente en la puerta, con autorización
 * (membresía + rol de caja), validación Zod ya aplicada, user_id de la
 * SESIÓN (no del body) y auditoría con actor — abrir caja JAMÁS queda
 * bloqueado por una migración pendiente y el cliente ya no escribe.
 */

const openSchema = z.object({
  store_id: z.string().regex(uuidRegex),
  /** Billetes CUP contados al abrir (fondo inicial físico CUP). */
  counted_cup: z.number().min(0).refine((n) => n === Math.round(n * 100) / 100, {
    message: 'Máximo 2 decimales',
  }),
  /** Billetes USD contados al abrir (fondo inicial físico USD). */
  counted_usd: z.number().min(0).refine((n) => n === Math.round(n * 100) / 100, {
    message: 'Máximo 2 decimales',
  }).default(0),
  /** Notas de apertura (libre). */
  opening_note: z.string().max(1000).optional().nullable(),
  /** Motivo de la diferencia contado − libro físico (exigido por el RPC). */
  difference_note: z.string().max(1000).optional().nullable(),
  /** Clave de idempotencia estable por apertura lógica (patrón v2.26). */
  idempotency_key: z.string().max(128).optional().nullable(),
});

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { allowed } = await rateLimit(`cash-open:${session.user.id}`, { windowMs: 60_000, maxRequests: 10 });
  if (!allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });

  const body = await req.json();
  const parsed = openSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid data', details: parsed.error.format() }, { status: 400 });

  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server config error' }, { status: 500 });

  const { data, error } = await supabaseAdmin.rpc('open_cash_shift', {
    p_store_id: parsed.data.store_id,
    p_opening_balance_cup: parsed.data.counted_cup,
    p_opening_balance_usd: parsed.data.counted_usd ?? 0,
    p_opening_note: parsed.data.opening_note || null,
    p_difference_note: parsed.data.difference_note || null,
    p_idempotency_key: parsed.data.idempotency_key || null,
    p_user_id: session.user.id,
  });

  if (error) {
    const msg = error.message || '';
    // RPC ausente del esquema (entorno sin 20261024120000 aplicada):
    // degradación explícita SERVER-SIDE (F6d) — el INSERT legado lo ejecuta
    // esta ruta con autorización y actor verificados; el cliente ya no
    // escribe jamás (antes degradaba el propio navegador bajo RLS).
    if (error.code === 'PGRST202' || /Could not find (the )?function/i.test(msg)) {
      return legacyFallbackInsert(parsed.data, session, supabaseAdmin);
    }
    if (msg.includes('ERR_SHIFT_ALREADY_OPEN')) {
      return NextResponse.json(
        { error: 'Ya existe un turno pendiente para esta tienda. Cierra el turno actual antes de abrir uno nuevo.' },
        { status: 409 },
      );
    }
    if (msg.includes('ERR_OPENING_DIFFERENCE_NOTE_REQUIRED')) {
      return NextResponse.json({ error: msg, code: 'ERR_OPENING_DIFFERENCE_NOTE_REQUIRED' }, { status: 422 });
    }
    if (msg.includes('ERR_EXCHANGE_RATE_UNAVAILABLE')) {
      return NextResponse.json(
        { error: 'No hay tasa USD configurada para la tienda: configura la tasa antes de declarar apertura en USD.' },
        { status: 409 },
      );
    }
    if (msg.includes('ERR_FORBIDDEN_ROLE') || msg.includes('ERR_UNAUTHORIZED')) {
      return NextResponse.json({ error: 'No autorizado para abrir turno en esta tienda' }, { status: 403 });
    }
    if (msg.includes('ERR_INVALID_AMOUNT') || msg.includes('ERR_AMOUNT_PRECISION')) {
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    if (msg.includes('ERR_IDEMPOTENCY_KEY_REUSE')) {
      return NextResponse.json({ error: 'Reintento inconsistente: cambia los valores o intenta de nuevo' }, { status: 409 });
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  return NextResponse.json({ success: true, ...(data as object || {}) });
}

/** Roles que pueden abrir turno — espejo del RPC open_cash_shift
 *  (has_store_role_as admin/manager/encargado/clerk). */
const OPEN_ROLES = ['admin', 'manager', 'encargado', 'clerk'] as const;

function canOpenOnStore(session: AuthenticatedSession, storeId: string): boolean {
  const user = session.user as { role?: string; memberships?: Array<{ store_id: string; role: string; status: string }> };
  if (user.role === 'admin' || user.role === 'superadmin') return true;
  return (user.memberships ?? []).some(
    (m) => m.store_id === storeId && m.status === 'active' && (OPEN_ROLES as readonly string[]).includes(m.role),
  );
}

/**
 * F6d — INSERT legado de apertura, ahora SERVER-SIDE. Réplica fiel del
 * payload que construía la vista (CP-CASH-OPENING-001) con dos
 * endurecimientos: user_id sale de la SESIÓN verificada (no del body) y la
 * autorización se comprueba en la ruta (antes solo RLS de membresía). La
 * diferencia de apertura (contado − libro) se calcula aquí con la MISMA
 * precedencia que usaba la vista: physical_cash por moneda y, en su ausencia,
 * expected_cash/expected_cash_usd de get_cash_shift_expected (si ese RPC
 * tampoco existe, las diferencias quedan NULL — degradación limpia).
 */
async function legacyFallbackInsert(
  body: { store_id: string; counted_cup: number; counted_usd: number; opening_note?: string | null; difference_note?: string | null },
  session: AuthenticatedSession,
  supabaseAdmin: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
): Promise<Response> {
  if (!canOpenOnStore(session, body.store_id)) {
    return NextResponse.json({ error: 'No autorizado para abrir turno en esta tienda' }, { status: 403 });
  }

  const r2v = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
  const countedCup = r2v(body.counted_cup);
  const countedUsd = r2v(body.counted_usd);

  // Base del libro físico por moneda (misma precedencia que la vista).
  let baseCup: number | null = null;
  let baseUsd: number | null = null;
  try {
    const { data: expected, error: expectedError } = await supabaseAdmin.rpc('get_cash_shift_expected', {
      p_store_id: body.store_id,
    });
    if (!expectedError && expected) {
      const exp = expected as {
        physical_cash?: { CUP?: number; USD?: number } | null;
        expected_cash?: number;
        expected_cash_usd?: number;
      };
      baseCup = r2v(exp.physical_cash != null ? Number(exp.physical_cash.CUP) || 0 : Number(exp.expected_cash) || 0);
      baseUsd = r2v(exp.physical_cash != null ? Number(exp.physical_cash.USD) || 0 : Number(exp.expected_cash_usd) || 0);
    }
  } catch {
    // RPC también ausente → diferencias NULL (degradación limpia).
  }

  const diffCup = baseCup != null && Math.abs(countedCup - baseCup) > 0.01 ? r2v(countedCup - baseCup) : null;
  const diffUsd = baseUsd != null && Math.abs(countedUsd - baseUsd) > 0.01 ? r2v(countedUsd - baseUsd) : null;
  const motivo = body.difference_note?.trim() || null;
  const diffNote = (diffCup != null || diffUsd != null)
    ? `[APERTURA CON DIFERENCIA DOCUMENTADA] libro CUP ${baseCup ?? 0} / USD ${baseUsd ?? 0}; contado CUP ${countedCup} / USD ${countedUsd}. Causa: ${motivo ?? ''}`
    : null;
  const notes = [body.opening_note?.trim() || '', diffNote ?? ''].filter(Boolean).join(' ') || null;

  const { data: row, error: insertError } = await supabaseAdmin
    .from('cash_closures')
    .insert({
      store_id: body.store_id,
      user_id: session.user.id,
      declared_cash: countedCup,
      opening_balance: countedCup,
      opening_balance_cup: countedCup,
      opening_balance_usd: countedUsd,
      opening_difference_cup: diffCup,
      opening_difference_usd: diffUsd,
      opening_difference_note: motivo,
      declared_cash_usd: countedUsd,
      declared_vouchers: 0,
      declared_total: countedCup,
      system_expected_total: 0,
      difference: 0,
      notes,
      status: 'pendiente',
    })
    .select('id, store_id, status, declared_cash, declared_cash_usd, declared_vouchers, declared_total, opening_balance_cup, opening_balance_usd, opening_difference_cup, opening_difference_usd, opening_difference_note, notes, created_at')
    .single();

  if (insertError) {
    // 23505: índice único de un solo turno pendiente por tienda — el mismo
    // mensaje amigable que tenía el servicio de cliente (FIX F3-02).
    if ((insertError as { code?: string }).code === '23505') {
      return NextResponse.json(
        { error: 'Ya existe un turno pendiente para esta tienda. Cierra el turno actual antes de abrir uno nuevo.' },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: insertError.message }, { status: 400 });
  }

  // Auditoría server-side con actor de sesión (patrón auditSafe F6a).
  try {
    await supabaseAdmin.from('audit_logs').insert({
      user_id: session.user.id,
      store_id: body.store_id,
      action: 'cash_shift_opened_legacy_fallback',
      table_name: 'cash_closures',
      record_id: (row as { id?: string } | null)?.id ?? null,
      metadata: {
        via: 'legacy_fallback',
        reason: 'RPC open_cash_shift ausente del esquema',
        counted_cup: countedCup,
        counted_usd: countedUsd,
        base_cup: baseCup,
        base_usd: baseUsd,
        difference_cup: diffCup,
        difference_usd: diffUsd,
      },
    });
  } catch (e) {
    logger.error('AUDIT', 'CASH_OPEN_LEGACY_AUDIT_WRITE_FAILED', {
      storeId: body.store_id,
      error: e instanceof Error ? e.message : String(e),
    });
  }

  return NextResponse.json({ success: true, via: 'legacy', data: row });
}

export const POST = withTracing(
  withAuth(postHandler as Parameters<typeof withAuth>[0]) as Parameters<typeof withTracing>[0],
  'POST /api/cash-closures/open'
);
