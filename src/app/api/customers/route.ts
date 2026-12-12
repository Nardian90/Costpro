/**
 * GET /api/customers?store_id=X&search=term&limit=20&page=1
 * POST /api/customers — crear cliente
 * PATCH /api/customers — actualizar cliente
 */
import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { canManageStore } from '@/lib/roles';
import { validateOrigin } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { createApiError } from '@/lib/api-errors';
import { logger } from '@/lib/logger';
import { z } from 'zod';

const createSchema = z.object({
  store_id: z.string().min(1),
  name: z.string().min(1),
  ci: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  address: z.string().optional(),
  notes: z.string().optional(),
});

async function getHandler(req: NextRequest, session: AuthenticatedSession) {
  const url = new URL(req.url);
  const storeId = url.searchParams.get('store_id');
  if (!storeId) return NextResponse.json(createApiError('BAD_REQUEST'), { status: 400 });
  if (!canManageStore(session.user, storeId)) return NextResponse.json(createApiError('FORBIDDEN'), { status: 403 });

  const { getSupabaseAdminSafe } = await import('@/lib/supabase-admin');
  const supabase = getSupabaseAdminSafe();
  if (!supabase) return NextResponse.json(createApiError('CONFIG_ERROR'), { status: 500 });

  const page = Number(url.searchParams.get('page') || 1);
  const limit = Math.min(Number(url.searchParams.get('limit') || 20), 100);
  const search = url.searchParams.get('search');
  const from = (page - 1) * limit;

  let query = supabase.from('customers').select('*', { count: 'exact' })
    .eq('store_id', storeId).eq('is_active', true)
    .order('name', { ascending: true }).range(from, from + limit - 1);

  if (search) {
    query = query.or(`name.ilike.%${search}%,ci.ilike.%${search}%,phone.ilike.%${search}%,email.ilike.%${search}%`);
  }

  const { data, error, count } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data, pagination: { page, limit, total: count ?? 0 } });
}

async function postHandler(req: NextRequest, session: AuthenticatedSession) {
  if (!validateOrigin(req)) return NextResponse.json(createApiError('INVALID_ORIGIN'), { status: 403 });
  const { allowed } = await rateLimit(`customers:${session.user.id}`, { windowMs: 60_000, maxRequests: 20 });
  if (!allowed) return NextResponse.json(createApiError('RATE_LIMITED'), { status: 429 });

  const body = await req.json();
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ...createApiError('INVALID_DATA'), details: parsed.error.format() }, { status: 400 });
  if (!canManageStore(session.user, parsed.data.store_id)) return NextResponse.json(createApiError('FORBIDDEN'), { status: 403 });

  const { getSupabaseAdminSafe } = await import('@/lib/supabase-admin');
  const supabase = getSupabaseAdminSafe();
  if (!supabase) return NextResponse.json(createApiError('CONFIG_ERROR'), { status: 500 });

  // ── R-16 (PRO-002): dedup server-side del alta de clientes ─────────────
  // Primera línea: pre-check amigable → 409 CUSTOMER_DUPLICATE con los
  // candidatos. Última línea (fail-closed): el índice único parcial
  // idx_customers_store_ci_local de la migración
  // 20261212130000_cp_pro002_customer_dedup_identity.sql cubre carreras
  // y variantes de espaciado que el pre-check no atrapa.
  // Espejo exacto de normalize_customer_name/ci (misma migración):
  // trim → colapso de espacios internos → mayúsculas (sin plegar acentos).
  // Alcance: solo clientes LOCALES y activos (master_party_id IS NULL) —
  // las filas vinculadas al clasificador (R-15) deduplican por su cuenta.
  // Homónimos reales sin ci y sin el mismo teléfono son legítimos.
  const normKey = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();
  const normName = normKey(parsed.data.name);
  const rawCi = (parsed.data.ci ?? '').trim();
  const rawPhone = (parsed.data.phone ?? '').trim();

  const localActive = () =>
    supabase
      .from('customers')
      .select('id, name, ci, phone')
      .eq('store_id', parsed.data.store_id)
      .eq('is_active', true)
      .is('master_party_id', null)
      .limit(50);

  type DupConflict = { id: string; name: string; ci: string | null; phone: string | null; reason: 'ci' | 'name+phone' };
  const conflicts: DupConflict[] = [];

  if (rawCi) {
    const { data: byCi } = await localActive()
      .not('ci', 'is', null)
      .neq('ci', '')
      .ilike('ci', rawCi.toUpperCase());
    for (const c of byCi ?? []) conflicts.push({ ...c, reason: 'ci' });
  }
  if (rawPhone && conflicts.length === 0) {
    const { data: byName } = await localActive().ilike('name', normName);
    for (const c of byName ?? []) {
      if (normKey(c.name) === normName && normKey(c.phone ?? '') === normKey(rawPhone)) {
        conflicts.push({ ...c, reason: 'name+phone' });
      }
    }
  }
  if (conflicts.length > 0) {
    return NextResponse.json(createApiError('CUSTOMER_DUPLICATE', { conflicts }), { status: 409 });
  }

  const { data, error } = await supabase.from('customers').insert({
    ...parsed.data,
    created_by: session.user.id,
  }).select('*').single();

  if (error) {
    // Última línea fail-closed (R-16): violación del índice único —
    // carrera concurrente o variante de espaciado en ci (p. ej. ' 001 ').
    if (error.code === '23505' || /idx_customers_store_ci_local|duplicate key/i.test(error.message ?? '')) {
      return NextResponse.json(createApiError('CUSTOMER_DUPLICATE', { conflict: 'ci' }), { status: 409 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  logger.info('DATABASE', 'CUSTOMER_CREATED', { storeId: parsed.data.store_id, userId: session.user.id });
  return NextResponse.json(data);
}

export const GET = withTracing(withAuth(getHandler) as any, 'GET /api/customers');
export const POST = withTracing(withAuth(postHandler) as any, 'POST /api/customers');
