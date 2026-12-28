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
import { canViewStore, isAdminLevel } from '@/lib/roles';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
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
