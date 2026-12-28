/**
 * PUERTA DE DATOS POR DOMINIO — Comisiones · service.ts
 * (ADNEGOCIO-ARCH-GW-F8, lote 1 — familia de REGLAS de comisión)
 * ============================================================================
 * Operaciones de la puerta de Comisiones. La lógica de acceso a datos que
 * vivía embebida en `/api/commissions/rules` y `/api/commissions/rules/[id]`
 * (escrituras directas en commission_rules / commission_rule_products — H-06)
 * se ejecuta aquí; las rutas son adaptadores delgados.
 *
 * Garantías (misión F8 §6):
 *  1. Identidad: `session.user` proviene del wrapper withAuth (JWT de cookies).
 *  2. Tienda: el `store_id` del cliente NO se acepta a ciegas — se verifica
 *     membresía activa (canViewStore) en servidor ANTES de tocar los datos.
 *  3. Rol: escritura = rol global admin/superadmin/manager (gate histórico);
 *     borrado = admin/superadmin (gate histórico) — espejo de RLS.
 *  4. Pertenencia: PATCH/DELETE resuelven la regla por id con el cliente de
 *     SESIÓN (RLS) → una regla de otra tienda es inexistente (404, sin datos).
 *  5. Barrera final: cliente de SESIÓN con RLS (ningún service_role aquí).
 *  6. Sin cambios funcionales: esquemas, validaciones, inserciones y el
 *     rollback compensatorio son los históricos, trasladados VERBATIM.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canManageStore, canViewStore, isAdminLevel } from '@/lib/roles';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import {
  businessDayOf,
  instantForBusinessDay,
  todayBusinessDay,
} from '@/lib/cash-report/period-attribution';
import {
  ComisionesError,
  RULE_TYPES,
  FORBIDDEN_DELETE_BODY,
  FORBIDDEN_STORE_BODY,
  FORBIDDEN_WRITE_BODY,
  type CreateRuleBody,
  type ListRulesQuery,
  type ListRulesResult,
  type RuleRow,
  type UpdateRuleBody,
  NO_STORE_BODY,
  PAYMENT_NOT_FOUND_BODY,
  FORBIDDEN_PAY_BODY,
  createPaymentBodySchema,
  type CreatePaymentBody,
  type ListPaymentsQuery,
  type UpdatePaymentInput,
} from './contracts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─────────────────────────────────────────────────────────────────────────────
// Contexto (determinado por el servidor) y autorización
// ─────────────────────────────────────────────────────────────────────────────

export interface ComisionesCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa — barrera final). */
  db: SupabaseClient;
}

export function comisionesCtx(session: AuthenticatedSession): ComisionesCtx {
  return { session, db: getSupabaseForSession(session) };
}

/** Lectura/escritura sobre una tienda: membresía activa o admin global (espejo RLS SELECT). */
export function assertCanAccessStore(ctx: ComisionesCtx, storeId: string): void {
  if (!canViewStore(ctx.session.user, storeId)) {
    throw new ComisionesError(403, { ...FORBIDDEN_STORE_BODY });
  }
}

/** INSERT/UPDATE: gate histórico de rol global (RLS lo revalida con membership). */
export function assertCanWriteRules(ctx: ComisionesCtx): void {
  const role = ctx.session.user.role;
  if (!isAdminLevel(role) && role !== 'manager') {
    throw new ComisionesError(403, { ...FORBIDDEN_WRITE_BODY });
  }
}

/** DELETE: gate histórico admin (espejo RLS DELETE = is_admin()). */
export function assertCanDeleteRules(ctx: ComisionesCtx): void {
  if (!isAdminLevel(ctx.session.user.role)) {
    throw new ComisionesError(403, { ...FORBIDDEN_DELETE_BODY });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Lectura: listado de reglas (hidratación de product_specific + historial)
// ─────────────────────────────────────────────────────────────────────────────

export async function listRules(ctx: ComisionesCtx, rawQuery: Record<string, string | undefined>): Promise<ListRulesResult> {
  const { db } = ctx;
  const storeId = rawQuery.store_id;
  const workerId = rawQuery.worker_id;
  const includeHistory = rawQuery.history === 'true';

  if (!storeId) {
    throw new ComisionesError(400, { error: 'store_id es requerido' });
  }
  // F8: el filtro `.or()` interpolaba worker_id sin validar → se exige UUID.
  if (workerId && !UUID_RE.test(workerId)) {
    throw new ComisionesError(400, { error: 'worker_id inválido' });
  }
  assertCanAccessStore(ctx, storeId);

  let query = db
    .from('commission_rules')
    .select('*')
    .eq('store_id', storeId)
    .order('priority', { ascending: false });

  if (workerId) {
    query = query.or(`worker_id.eq.${workerId},worker_id.is.null`);
  }

  const { data: rules, error } = await query;
  if (error) throw new ComisionesError(500, { error: error.message });

  // v2 (2026-07-15): hidratar reglas product_specific con sus product_ids asociados
  // v3 (2026-07-17): incluir commission_amount y commission_mode por producto individual
  let rulesHydrated: any[] = rules || [];
  const productSpecificRules = (rules || []).filter((r: any) => r.type === 'product_specific');
  if (productSpecificRules.length > 0) {
    const { data: rpData } = await db
      .from('commission_rule_products')
      .select('rule_id, product_id, commission_amount, commission_mode, products:product_id (id, name, sku, price, price_currency)')
      .in('rule_id', productSpecificRules.map((r: any) => r.id));
    const rpMap: Record<string, any[]> = {};
    const rpProductsMap: Record<string, any[]> = {};
    const rpConfigsMap: Record<string, Record<string, { amount: number | null; mode: 'per_sale' | 'per_unit' }>> = {};
    for (const rp of (rpData || [])) {
      if (!rpMap[rp.rule_id]) rpMap[rp.rule_id] = [];
      rpMap[rp.rule_id].push(rp.product_id);
      if (!rpProductsMap[rp.rule_id]) rpProductsMap[rp.rule_id] = [];
      rpProductsMap[rp.rule_id].push(rp.products);
      if (!rpConfigsMap[rp.rule_id]) rpConfigsMap[rp.rule_id] = {};
      if (rp.commission_amount != null || rp.commission_mode != null) {
        rpConfigsMap[rp.rule_id][rp.product_id] = {
          amount: rp.commission_amount != null ? Number(rp.commission_amount) : null,
          mode: (rp.commission_mode as 'per_sale' | 'per_unit') || 'per_sale',
        };
      }
    }
    rulesHydrated = (rules || []).map((r: any) => ({
      ...r,
      product_ids: rpMap[r.id] || [],
      products: rpProductsMap[r.id] || [],
      product_configs: rpConfigsMap[r.id] || {},
      product_commission_mode: r.product_commission_mode || 'per_sale',
    }));
  }

  // Si se pide historial, cargar versiones
  let versions: Record<string, unknown[]> = {};
  if (includeHistory && rulesHydrated && rulesHydrated.length > 0) {
    const ruleIds = rulesHydrated.map((r: any) => r.id);
    const { data: vData } = await db
      .from('commission_rule_versions')
      .select('*')
      .in('rule_id', ruleIds)
      .order('version', { ascending: false });
    versions = (vData || []).reduce((acc: Record<string, unknown[]>, v: any) => {
      if (!acc[v.rule_id]) acc[v.rule_id] = [];
      acc[v.rule_id].push(v);
      return acc;
    }, {});
  }

  return {
    rules: rulesHydrated,
    versions: includeHistory ? versions : undefined,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Escritura: alta de regla
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Alta de regla. `body` ya validado por el adaptador con `createRuleBodySchema`
 * (patrón F6a: la ruta parsea con el contrato de la puerta y pasa parsed.data).
 * Orden histórico: cuerpo (400, en la ruta) → rol (403) → requeridos (400) →
 * tienda (403) → validaciones de negocio (400).
 */
export async function createRule(ctx: ComisionesCtx, body: CreateRuleBody): Promise<{ rule: RuleRow }> {
  const { db } = ctx;

  assertCanWriteRules(ctx);

  const {
    store_id, worker_id, type, value_percent, fixed_value, salary_amount,
    base_calculation, priority, valid_from, valid_to,
    min_price, max_price, product_commission_amount, product_ids,
    product_commission_mode, product_configs,
  } = body;

  if (!store_id || !type || !valid_from) {
    throw new ComisionesError(400, { error: 'Campos requeridos: store_id, type, valid_from' });
  }

  // F8: membresía explícita en servidor (antes dependía solo de RLS).
  assertCanAccessStore(ctx, store_id);

  // FIX SEC-TS-10: validar el payload ANTES del INSERT para devolver 400.
  const VALID_TYPES = RULE_TYPES;
  if (!VALID_TYPES.includes(type as never)) {
    throw new ComisionesError(400, { error: `Tipo de regla inválido: '${type}'. Válidos: ${VALID_TYPES.join(', ')}` });
  }
  const pct = value_percent == null ? null : Number(value_percent);
  if (pct != null && (Number.isNaN(pct) || pct < 0 || pct > 100)) {
    throw new ComisionesError(400, { error: 'value_percent debe ser un número entre 0 y 100' });
  }
  if ((type === 'percentage_sales' || type === 'scale_percentage') && (pct == null || Number.isNaN(pct))) {
    throw new ComisionesError(400, { error: `Las reglas ${type} requieren value_percent` });
  }
  if (type === 'hybrid' && (pct == null || salary_amount == null)) {
    throw new ComisionesError(400, { error: 'Las reglas hybrid requieren salary_amount y value_percent' });
  }
  if ((type === 'fixed_amount' || type === 'salary_based' || type === 'hybrid' || type === 'product_specific')
      && type !== 'hybrid') {
    const reqField = type === 'fixed_amount' ? 'fixed_value' : type === 'salary_based' ? 'salary_amount' : type === 'product_specific' ? 'product_commission_amount' : '';
    if (reqField && (body[reqField] == null || Number(body[reqField]) < 0)) {
      throw new ComisionesError(400, { error: `Las reglas ${type} requieren ${reqField} >= 0` });
    }
  }

  // Validación: product_specific requiere product_ids[]
  if (type === 'product_specific' && (!product_ids || (product_ids as unknown[]).length === 0)) {
    throw new ComisionesError(400, { error: 'Las reglas product_specific requieren al menos un product_id' });
  }

  // 1. Insertar la regla
  const { data, error } = await db
    .from('commission_rules')
    .insert({
      store_id,
      worker_id: worker_id || null,
      type,
      value_percent: value_percent ?? null,
      fixed_value: fixed_value ?? null,
      salary_amount: salary_amount ?? null,
      base_calculation: base_calculation || 'total_sales',
      priority: priority ?? 0,
      valid_from,
      valid_to: valid_to || null,
      // v2
      min_price: min_price ?? null,
      max_price: max_price ?? null,
      product_commission_amount: product_commission_amount ?? null,
      // v3 (2026-07-17): modo default de la regla product_specific (persistido en DB)
      product_commission_mode: product_commission_mode || null,
      created_by: UUID_RE.test(ctx.session.user.id || '') ? ctx.session.user.id : null,
    })
    .select()
    .single();

  if (error) {
    throw new ComisionesError(500, { error: error.message });
  }

  // 2. Si es product_specific, insertar asociaciones en commission_rule_products
  if (type === 'product_specific' && product_ids && (product_ids as unknown[]).length > 0) {
    const defaultMode = product_commission_mode || 'per_sale';
    const inserts = (product_ids as string[]).map((pid) => {
      const cfg = (product_configs as Record<string, { amount?: number | null; mode?: 'per_sale' | 'per_unit' }> | undefined)?.[pid];
      return {
        rule_id: data.id,
        product_id: pid,
        commission_amount: cfg?.amount != null ? cfg.amount : null,
        commission_mode: cfg?.mode || defaultMode,
      };
    });
    const { error: rpErr } = await db
      .from('commission_rule_products')
      .insert(inserts);
    if (rpErr) {
      // Rollback: borrar la regla recién creada
      await db.from('commission_rules').delete().eq('id', data.id);
      throw new ComisionesError(500, { error: `Error asociando productos: ${rpErr.message}` });
    }
  }

  return { rule: data as unknown as RuleRow };
}

// ─────────────────────────────────────────────────────────────────────────────
// Escritura: actualización parcial de regla
// ─────────────────────────────────────────────────────────────────────────────

/** Resuelve una regla por id con el cliente de sesión (RLS): ajena ⇒ 404. */
async function loadRuleForUpdate(ctx: ComisionesCtx, id: string, columns: string) {
  const { data, error } = await ctx.db
    .from('commission_rules')
    .select(columns)
    .eq('id', id)
    .single();
  if (error || !data) {
    throw new ComisionesError(404, { error: 'Regla no encontrada' });
  }
  // F8: pertenencia explícita (defensa en profundidad sobre el SELECT con RLS).
  assertCanAccessStore(ctx, (data as unknown as RuleRow).store_id);
  return data as unknown as RuleRow;
}

/** Edición parcial. `body` ya validado por el adaptador con `updateRuleBodySchema`. */
export async function updateRule(ctx: ComisionesCtx, id: string | null, body: UpdateRuleBody): Promise<{ rule: RuleRow }> {
  const { db } = ctx;
  if (!id) {
    throw new ComisionesError(400, { error: 'ID requerido' });
  }

  assertCanWriteRules(ctx);

  // Verificar ownership: la regla debe pertenecer a una tienda donde el usuario tenga membership
  const existing = await loadRuleForUpdate(ctx, id, 'store_id, type');

  // Extraer campos a actualizar
  // v3 (2026-07-17): FIX CRÍTICO — product_configs y product_commission_mode
  // se extraen del body y se persisten en commission_rule_products.
  const {
    worker_id, type, value_percent, fixed_value, salary_amount,
    base_calculation, priority, valid_from, valid_to,
    min_price, max_price, product_commission_amount, product_ids,
    product_configs, product_commission_mode,
  } = body;

  const update: Record<string, any> = {};
  if (worker_id !== undefined) update.worker_id = worker_id || null;
  if (type !== undefined) update.type = type;
  if (value_percent !== undefined) update.value_percent = value_percent ?? null;
  if (fixed_value !== undefined) update.fixed_value = fixed_value ?? null;
  if (salary_amount !== undefined) update.salary_amount = salary_amount ?? null;
  if (base_calculation !== undefined) update.base_calculation = base_calculation;
  if (priority !== undefined) update.priority = priority;
  if (valid_from !== undefined) update.valid_from = valid_from;
  if (valid_to !== undefined) update.valid_to = valid_to || null;
  if (min_price !== undefined) update.min_price = min_price ?? null;
  if (max_price !== undefined) update.max_price = max_price ?? null;
  if (product_commission_amount !== undefined) update.product_commission_amount = product_commission_amount ?? null;
  // v3 (2026-07-17): persistir product_commission_mode en la columna nueva
  if (product_commission_mode !== undefined) update.product_commission_mode = product_commission_mode || null;

  const { data, error } = await db
    .from('commission_rules')
    .update(update)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    throw new ComisionesError(500, { error: error.message });
  }

  const updated = data as unknown as RuleRow;
  // Si se enviaron product_ids Y la regla es product_specific, reemplazar asociaciones
  if (product_ids !== undefined && (updated.type === 'product_specific' || type === 'product_specific')) {
    // Borrar las existentes
    await db.from('commission_rule_products').delete().eq('rule_id', id);
    // Insertar las nuevas con configs por producto
    if (Array.isArray(product_ids) && product_ids.length > 0) {
      const defaultMode = product_commission_mode || 'per_sale';
      const inserts = product_ids.map((pid: string) => {
        const cfg = (product_configs as Record<string, { amount?: number | null; mode?: 'per_sale' | 'per_unit' }> | undefined)?.[pid];
        return {
          rule_id: id,
          product_id: pid,
          commission_amount: cfg?.amount != null ? cfg.amount : null,
          commission_mode: cfg?.mode || defaultMode,
        };
      });
      const { error: rpErr } = await db
        .from('commission_rule_products')
        .insert(inserts);
      if (rpErr) {
        throw new ComisionesError(500, { error: `Regla actualizada pero error asociando productos: ${rpErr.message}` });
      }
    }
  }

  return { rule: data as unknown as RuleRow };
}

// ─────────────────────────────────────────────────────────────────────────────
// Escritura: baja de regla
// ─────────────────────────────────────────────────────────────────────────────

export async function deleteRule(ctx: ComisionesCtx, id: string | null): Promise<{ success: true; id: string }> {
  const { db } = ctx;
  if (!id) {
    throw new ComisionesError(400, { error: 'ID requerido' });
  }

  assertCanDeleteRules(ctx);

  // Verificar ownership primero
  await loadRuleForUpdate(ctx, id, 'store_id');

  // cascade elimina commission_rule_products automáticamente
  const { error } = await db
    .from('commission_rules')
    .delete()
    .eq('id', id);

  if (error) {
    throw new ComisionesError(500, { error: error.message });
  }

  return { success: true, id };
}

// ─────────────────────────────────────────────────────────────────────────────
// Pagos de comisión (lote 2 — ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-002)
// ─────────────────────────────────────────────────────────────────────────────
// Lógica trasladada VERBATIM desde las rutas. FIN-014 intacta: el pago se
// ejecuta con el RPC `pay_commission` (protocolo del cajón + guard físico por
// moneda + idempotencia, atómicos en el servidor) usando el cliente de SESIÓN
// y p_user_id = usuario de la sesión. Autorización explícita en servidor:
//   listado / lectura   → membresía activa de la tienda (canViewStore; espejo RLS SELECT)
//   alta (draft)        → rol global admin/superadmin/manager + canManageStore (histórico, H-8)
//   approve / cancel    → rol global admin/superadmin/manager (histórico) + membresía (canViewStore)
//   pay                 → canManageStore (histórico, FIN-014 §0.2) + gate del RPC

type PaymentRow = Record<string, any> & { id: string; store_id: string; status: string };

/** Tienda activa del perfil (canal de confianza del servidor: nunca del cliente). */
async function resolveActiveStore(ctx: ComisionesCtx): Promise<string> {
  const { data, error } = await ctx.db
    .from('profiles')
    .select('active_store_id')
    .eq('id', ctx.session.user.id)
    .single();
  if (error || !(data as { active_store_id?: string | null } | null)?.active_store_id) {
    throw new ComisionesError(400, { ...NO_STORE_BODY });
  }
  const storeId = (data as { active_store_id: string }).active_store_id;
  // F8: pertenencia explícita a la tienda activa (antes dependía solo de RLS).
  assertCanAccessStore(ctx, storeId);
  return storeId;
}

export async function listPayments(ctx: ComisionesCtx, query: ListPaymentsQuery): Promise<{ payments: unknown[]; count: number }> {
  const { store_id, worker_id, status, limit } = query;
  assertCanAccessStore(ctx, store_id);

  let q = ctx.db
    .from('commission_payments')
    .select('*, worker:workers(id, first_name, last_name, ci)')
    .eq('store_id', store_id)
    .order('period_start', { ascending: false })
    .limit(limit);

  if (worker_id) q = q.eq('worker_id', worker_id);
  if (status) q = q.eq('status', status);

  const { data, error } = await q;
  if (error) throw new ComisionesError(500, { error: error.message });
  return { payments: data || [], count: data?.length || 0 };
}

/**
 * Alta de pago (borrador). `body` ya validado por el adaptador con
 * `createPaymentBodySchema`. IMPORTES: calculated_amount se RECALCULA en
 * servidor (FIX C5) salvo modo manual / reglas avanzadas (se respeta el del
 * cliente) — regla histórica intacta.
 */
export async function createPayment(ctx: ComisionesCtx, body: CreatePaymentBody): Promise<{ payment: PaymentRow }> {
  const { db, session } = ctx;
  const {
    store_id, worker_id, period_start, period_end,
    calculated_amount, final_amount, rule_applied_id,
    calculated_breakdown, manual_adjustment_reason, status,
  } = body;

  if (!store_id || !worker_id || !period_start || !period_end) {
    throw new ComisionesError(400, { error: 'Campos requeridos: store_id, worker_id, period_start, period_end' });
  }

  const role = session.user.role;
  if (!isAdminLevel(role) && role !== 'manager') {
    throw new ComisionesError(403, { ...FORBIDDEN_WRITE_BODY });
  }

  // Iteración 11.4 (H-8): validar membresía del caller en el store
  if (!canManageStore(session.user, store_id)) {
    throw new ComisionesError(403, { error: 'No tienes acceso a esta tienda' });
  }

  // FIX-A2 (2026-07-14): validar que worker pertenece a store
  const { data: workerCheck, error: workerErr } = await db
    .from('workers')
    .select('store_id')
    .eq('id', worker_id)
    .single();
  if (workerErr || !workerCheck) {
    throw new ComisionesError(404, { error: 'Trabajador no encontrado' });
  }
  if (workerCheck.store_id !== store_id) {
    throw new ComisionesError(400, { error: 'El trabajador no pertenece a esta tienda' });
  }

  if (period_start > period_end) {
    throw new ComisionesError(400, { error: 'period_start > period_end' });
  }

  // FIX C5: recalcular calculated_amount server-side para evitar manipulación del cliente.
  // (…excepciones modo manual y reglas avanzadas — ver historial en la ruta original)
  const { selectApplicableRule, calculateCommission } = await import('@/lib/commission-engine');

  const bd = calculated_breakdown as any;
  const isManualMode = bd?.calculation_mode === 'manual'
    || (bd?.product_breakdown?.some((pb: any) => pb.rule_type === 'manual'));

  const hasAdvancedRules = bd?.product_breakdown?.some(
    (pb: any) => pb.rule_type && pb.rule_type !== 'none' && pb.rule_type !== 'manual'
  );

  const trustClientCalculation = isManualMode || hasAdvancedRules;

  // Cargar reglas aplicables
  const { data: rules } = await db
    .from('commission_rules')
    .select('*')
    .eq('store_id', store_id)
    .or(`worker_id.eq.${worker_id},worker_id.is.null`)
    .lte('valid_from', period_end)
    .or(`valid_to.is.null,valid_to.gte.${period_start}`);

  // Cargar ventas del periodo (mismo filtro que calculate/route.ts)
  const endDateExclusive = (() => {
    const [y, m, d] = period_end.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + 1);
    return dt.toISOString().split('T')[0];
  })();

  const { data: sales, error: salesErr } = await db
    .from('sales_transactions')
    .select('payment_cash, payment_transfer, amount_total')
    .eq('store_id', store_id)
    .eq('worker_id', worker_id)
    .gte('sale_date', period_start)
    .lt('sale_date', endDateExclusive);

  // FIX F1-residual: verificar error en query de ventas
  if (salesErr) {
    throw new ComisionesError(500, { error: `Error cargando ventas para recálculo: ${salesErr.message}` });
  }

  const workerSales = { cash: 0, transfer: 0, total: 0 };
  for (const s of sales || []) {
    workerSales.cash += Number(s.payment_cash) || 0;
    workerSales.transfer += Number(s.payment_transfer) || 0;
    workerSales.total += Number(s.amount_total) || 0;
  }

  const rule = selectApplicableRule((rules || []) as any, worker_id, period_end);
  const calc = calculateCommission(worker_id, workerSales, rule as any, { from: period_start, to: period_end });
  let serverCalculated = calc.commission_suggested;

  if (trustClientCalculation) {
    serverCalculated = Number(calculated_amount) || 0;
    if (calculated_breakdown) {
      calc.commission_suggested = serverCalculated;
      calc.calculation_explanation = bd.calculation_explanation || calc.calculation_explanation;
      (calc as any).product_breakdown = bd.product_breakdown;
      (calc as any).calculation_mode = bd.calculation_mode || (isManualMode ? 'manual' : 'rules');
      (calc as any).excluded_sales_total = bd.excluded_sales_total;
    }
  }

  const clientCalculated = Number(calculated_amount) || 0;
  const final_ = Number(final_amount) || 0;

  if (!trustClientCalculation && Math.abs(clientCalculated - serverCalculated) > 0.01) {
    console.warn(`[payments] calculated_amount mismatch: client=${clientCalculated} server=${serverCalculated}`);
  }

  if (Math.abs(final_ - serverCalculated) > 0.01 && !manual_adjustment_reason) {
    throw new ComisionesError(400, {
      error: `manual_adjustment_reason es obligatorio cuando final_amount (${final_}) difiere de calculated_amount (${serverCalculated})`,
    });
  }

  const { data, error } = await db
    .from('commission_payments')
    .insert({
      store_id,
      worker_id,
      period_start,
      period_end,
      calculated_amount: serverCalculated, // FIX C5: usar valor recalculado server-side
      final_amount: final_,
      manual_adjustment_reason: manual_adjustment_reason || null,
      calculated_breakdown: calc, // FIX C5: usar breakdown recalculado, no del cliente
      rule_applied_id: calc.rule_applied_id,
      status: status || 'draft',
      created_by: UUID_RE.test(session.user.id || '') ? session.user.id : null,
    })
    .select()
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new ComisionesError(409, { error: 'Ya existe un pago para este worker en este periodo (no cancelled)' });
    }
    throw new ComisionesError(500, { error: error.message });
  }

  return { payment: data as unknown as PaymentRow };
}

/** GET /api/commissions/payments/[id] — pago de la tienda activa de la sesión. */
export async function getPayment(ctx: ComisionesCtx, id: string | null): Promise<PaymentRow> {
  if (!id) throw new ComisionesError(400, { error: 'ID requerido' });
  const storeId = await resolveActiveStore(ctx);

  const { data, error } = await ctx.db
    .from('commission_payments')
    .select(`
        id, store_id, worker_id, period_start, period_end, due_date,
        final_amount, calculated_amount, status, payment_method,
        payment_reference, paid_at, paid_by, approved_by, approved_at,
        currency, exchange_rate, created_at, updated_at,
        worker:workers!inner(first_name, last_name, ci)
      `)
    .eq('id', id)
    .eq('store_id', storeId)
    .single();

  if (error || !data) throw new ComisionesError(404, { ...PAYMENT_NOT_FOUND_BODY });
  return data as unknown as PaymentRow;
}

/**
 * PATCH /api/commissions/payments/[id] — approve / pay / cancel (histórico VERBATIM).
 * `input` ya validado por el adaptador con `updatePaymentBodySchema`.
 */
export async function updatePayment(ctx: ComisionesCtx, id: string | null, input: UpdatePaymentInput): Promise<Record<string, unknown>> {
  const { db, session } = ctx;
  if (!id) throw new ComisionesError(400, { error: 'ID requerido' });

  const { action, payment_method, payment_reference, payment_date, currency, exchange_rate } = input;

  const storeId = await resolveActiveStore(ctx);

  // Autorización (CP-BRA-FINAL-COMPLIANCE-CLOSURE-001 §0.2/§5.3): la capacidad
  // de PAGAR es POR TIENDA (membresía activa admin/manager/encargado) o admin
  // de plataforma — canon canManageStore; la barrera final sigue siendo el RPC.
  if (action === 'pay') {
    if (!canManageStore(session.user, storeId)) {
      throw new ComisionesError(403, { ...FORBIDDEN_PAY_BODY });
    }
  } else {
    // approve/cancel: política vigente SIN decisión del propietario — sin cambios
    // (FIX-C3 2026-07-14: rol global admin/manager).
    if (!isAdminLevel(session.user.role) && session.user.role !== 'manager') {
      throw new ComisionesError(403, { ...FORBIDDEN_WRITE_BODY });
    }
  }

  const { data: commission, error: fetchError } = await db
    .from('commission_payments')
    .select('id, status, final_amount, store_id, worker_id')
    .eq('id', id)
    .eq('store_id', storeId)
    .single();

  if (fetchError || !commission) throw new ComisionesError(404, { ...PAYMENT_NOT_FOUND_BODY });
  const commissionRow = commission as unknown as PaymentRow;
  const currentStatus = commissionRow.status;
  const updateData: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (action === 'approve') {
    if (currentStatus !== 'draft') {
      throw new ComisionesError(400, { error: 'Solo se pueden aprobar comisiones en borrador' });
    }
    updateData.status = 'approved';
    updateData.approved_by = session.user.id;
    updateData.approved_at = new Date().toISOString();
  } else if (action === 'pay') {
    if (currentStatus === 'paid') {
      return { ...commissionRow, message: 'La comisión ya estaba pagada' };
    }
    if (currentStatus !== 'approved' && currentStatus !== 'draft') {
      throw new ComisionesError(400, { error: `No se puede pagar una comisión con estado "${currentStatus}"` });
    }
    if (!payment_method) {
      throw new ComisionesError(400, { error: 'payment_method es requerido para pagar' });
    }

    // ── ADENDA del negocio (2026-10-16): fecha del pago elegible ──
    const today = todayBusinessDay();
    const payDay = payment_date || today;

    if (payDay > today) {
      throw new ComisionesError(400, {
        error: `La fecha del pago (${payDay}) no puede ser posterior al día actual (${today})`,
      });
    }

    // Regla 2: no anterior a la fecha del último pago realizado del trabajador.
    const { data: lastPaid, error: lastPaidErr } = await db
      .from('commission_payments')
      .select('id, paid_at')
      .eq('store_id', storeId)
      .eq('worker_id', commissionRow.worker_id)
      .eq('status', 'paid')
      .neq('id', id)
      .order('paid_at', { ascending: false })
      .limit(1);
    if (lastPaidErr) {
      throw new ComisionesError(500, { error: lastPaidErr.message });
    }
    const lastPaidRow = lastPaid?.[0] as { id: string; paid_at: string } | undefined;
    const lastPaidDay = lastPaidRow?.paid_at ? businessDayOf(lastPaidRow.paid_at) : null;
    if (lastPaidDay && payDay < lastPaidDay) {
      throw new ComisionesError(400, {
        error: `La fecha del pago (${payDay}) no puede ser anterior a la fecha del último pago realizado (${lastPaidDay})`,
      });
    }

    // Fase A (misión integral 2026-10-24): RPC pay_commission — protocolo del
    // cajón (advisory por tienda) + validación física por moneda + idempotencia
    // natural, ATÓMICOS en el servidor. FIN-014: sin cambios.
    const paidAtIso = payDay === today ? new Date().toISOString() : instantForBusinessDay(payDay);
    const { data: rpcData, error: rpcError } = await db.rpc('pay_commission', {
      p_payment_id: id,
      p_payment_method: payment_method,
      p_reference: payment_reference || null,
      p_currency: currency,
      p_exchange_rate: exchange_rate,
      p_paid_at: paidAtIso,
      p_user_id: session.user.id || null,
    });
    if (rpcError) {
      const msg = String(rpcError.message || '');
      if (msg.includes('ERR_INSUFFICIENT_CURRENCY')) {
        throw new ComisionesError(422, { error: `Saldo físico insuficiente en caja: ${msg}`, code: 'ERR_INSUFFICIENT_CURRENCY' });
      }
      if (msg.includes('ERR_COMMISSION_STATE_CHANGED')) {
        throw new ComisionesError(409, { error: 'La comisión cambió de estado concurrentemente — reintentar' });
      }
      if (msg.includes('ERR_INVALID_COMMISSION_STATUS')) {
        throw new ComisionesError(400, { error: `No se puede pagar una comisión con estado "${currentStatus}"` });
      }
      if (msg.includes('ERR_FORBIDDEN_ROLE') || msg.includes('ERR_UNAUTHORIZED')) {
        throw new ComisionesError(403, { ...FORBIDDEN_WRITE_BODY });
      }
      // Entorno sin el RPC (migración 20261026000000 pendiente): fallback al
      // UPDATE directo previo para no interrumpir la operación registrada.
      if (msg.includes('does not exist') || msg.includes('PGRST202')) {
        const fallback: Record<string, unknown> = { updated_at: new Date().toISOString() };
        fallback.status = 'paid';
        fallback.paid_by = session.user.id;
        fallback.paid_at = paidAtIso;
        fallback.payment_method = payment_method;
        fallback.payment_reference = payment_reference || null;
        fallback.currency = currency;
        fallback.exchange_rate = exchange_rate;
        const { data, error } = await db
          .from('commission_payments')
          .update(fallback)
          .eq('id', id)
          .eq('store_id', storeId)
          .select()
          .single();
        if (error) {
          throw new ComisionesError(500, { error: error.message });
        }
        return data as Record<string, unknown>;
      }
      throw new ComisionesError(500, { error: rpcError.message });
    }
    if (rpcData?.idempotent_replay) {
      return { ...(rpcData.payment as Record<string, unknown>), message: rpcData.message as string };
    }
    return (rpcData?.payment ?? rpcData) as Record<string, unknown>;
  } else if (action === 'cancel') {
    if (currentStatus === 'paid') {
      throw new ComisionesError(400, { error: 'No se puede cancelar una comisión ya pagada' });
    }
    updateData.status = 'cancelled';
  }

  // action='pay' YA retornó dentro de su rama (RPC pay_commission); este UPDATE
  // directo solo sirve a approve/cancel.
  const { data, error } = await db
    .from('commission_payments')
    .update(updateData)
    .eq('id', id)
    .eq('store_id', storeId)
    .select()
    .single();

  if (error) {
    throw new ComisionesError(500, { error: error.message });
  }
  return data as Record<string, unknown>;
}
