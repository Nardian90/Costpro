/**
 * PUERTA DE DATOS POR DOMINIO — Plantillas de Fichas de Costo (PILOT-010
 * Línea B) · service.ts
 * ============================================================================
 * «Una sola puerta de datos por dominio» — Línea B de PILOT-010.
 *
 * QUÉ ES ESTE ARCHIVO
 *  La única implementación server-side de las 10 operaciones de ESCRITURA de
 *  `cost_sheet_templates` que antes hacía el navegador con el cliente
 *  Supabase (cost-sheet-template-service.ts ×10). Encadena por operación:
 *  VALIDAR (contracts Zod .strict()) → AUTORIZAR (espejo de la RLS
 *  20261110120000) → EJECUTAR (cliente Supabase DEL USUARIO → RLS activa
 *  como segunda barrera) → DEVOLVER TIPOS DEL DOMINIO.
 *
 * QUÉ NO ES
 *  - No define política nueva: reutiliza la RLS existente (objetivo 3).
 *  - No puentea RLS: TODAS las operaciones corren con el JWT del usuario
 *    (`getSupabaseForSession`). Si el espejo de autorización y la RLS
 *    difirieran, la RLS GANA (defense in depth).
 *  - No conoce HTTP: las rutas son adaptadores delgados.
 *
 * ESPEJO DE AUTORIZACIÓN (RLS 20261110120000 = autoridad):
 *  · SELECT: propietario ve sus privadas; todos ven system y las públicas
 *    autorizadas (global o tienda con acceso); admin ve todo.
 *  · INSERT: admin sin límites; autenticado SOLO privada propia
 *    (type='private', created_by=auth.uid(), store_id NULL).
 *  · UPDATE: admin; propietario de sus privadas SIN poder cambiar
 *    created_by/type/store_id (WITH CHECK).
 *  · DELETE: admin; propietario de sus privadas.
 *
 *  La puerta refleja ese espejo con gates explícitos ANTES de tocar la BD:
 *   - create public / publish / unpublish / change store → isAdminLevel.
 *   - update/delete de una plantilla NO privada (public/system) → isAdminLevel.
 *   - private: la lectura previa con el JWT del usuario ya filtra (un
 *     extraño ni siquiera la ve → 404), y la RLS UPDATE/DELETE del
 *     propietario aplica igualmente.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { isAdminLevel } from '@/lib/roles';
import { logger } from '@/lib/logger';
import {
  createTemplateSchema,
  updateTemplateSchema,
  publishTemplateSchema,
  unpublishTemplateSchema,
  changeTemplateStoreSchema,
  duplicateTemplateSchema,
  CostSheetTemplatesError,
  type CreateTemplateInput,
  type UpdateTemplateInput,
} from './contracts';

export interface CostSheetTemplatesCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa). */
  db: SupabaseClient;
}

export function costSheetTemplatesCtx(session: AuthenticatedSession): CostSheetTemplatesCtx {
  return { session, db: getSupabaseForSession(session) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Autorización (espejo de la RLS — la RLS sigue como barrera final)
// ─────────────────────────────────────────────────────────────────────────────

function assertAdmin(ctx: CostSheetTemplatesCtx, acción: string): void {
  if (isAdminLevel(ctx.session.user.role)) return;
  throw new CostSheetTemplatesError(
    403,
    'ERR_UNAUTHORIZED',
    `No tienes permisos para realizar esta operación con esta plantilla (${acción}).`,
  );
}

/**
 * Lectura previa de la plantilla con el JWT del usuario: la RLS de SELECT
 * filtra lo que el usuario no puede ver (privada ajena → null → 404).
 * Devuelve la fila cruda tal como la leía el servicio histórico.
 */
async function readTemplateOrFail(
  ctx: CostSheetTemplatesCtx,
  id: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await ctx.db.from('cost_sheet_templates').select('*').eq('id', id).maybeSingle();
  if (error) {
    logger.error('DATABASE', 'TEMPLATE_GATE_READ_FAILED', { id, error: error.message });
    throw new CostSheetTemplatesError(500, 'ERR_DATABASE', 'Error leyendo la plantilla.');
  }
  if (!data) {
    throw new CostSheetTemplatesError(404, 'ERR_NOT_FOUND', 'No se encontró la plantilla.');
  }
  return data as Record<string, unknown>;
}

/** Traduce errores PostgREST de la ejecución al contrato del dominio. */
function throwFromPostgrest(action: string, error: { message?: string; code?: string } | null): never {
  const pgCode = String(error?.code ?? '');
  const message = String(error?.message ?? '');
  logger.error('DATABASE', 'TEMPLATE_GATE_WRITE_FAILED', { action, pgCode, message: message.slice(0, 200) });
  if (pgCode === '42501') {
    throw new CostSheetTemplatesError(
      403,
      'ERR_UNAUTHORIZED',
      'No tienes permisos para realizar esta operación con esta plantilla.',
    );
  }
  if (pgCode === 'PGRST116' || message.includes('0 rows')) {
    throw new CostSheetTemplatesError(404, 'ERR_NOT_FOUND', 'No se encontró la plantilla.');
  }
  throw new CostSheetTemplatesError(500, 'ERR_DATABASE', `No se pudo ${action}: ${message || pgCode}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Operaciones (espejo 1:1 de cost-sheet-template-service.ts)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * createPrivateTemplate / createPublicTemplate (unificadas por `intent`).
 * La identidad SIEMPRE del servidor: created_by = session.user.id,
 * type/store_id según el intent (private → privada propia con store NULL,
 * exactamente lo que exige la política INSERT; public → gate admin).
 */
export async function createTemplate(
  ctx: CostSheetTemplatesCtx,
  input: CreateTemplateInput,
): Promise<Record<string, unknown>> {
  const p = createTemplateSchema.parse(input);
  if (p.intent === 'public') {
    assertAdmin(ctx, 'crear plantilla pública');
  }
  const row = {
    name: p.name,
    description: p.description?.trim() || null,
    category: p.category || 'General',
    data: p.data,
    type: p.intent === 'public' ? 'public' : 'private',
    created_by: ctx.session.user.id,
    store_id: p.intent === 'public' ? (p.storeId ?? null) : null,
  };
  const { data, error } = await ctx.db.from('cost_sheet_templates').insert(row).select('*').single();
  if (error) throwFromPostgrest('guardar la plantilla', error);
  return data as Record<string, unknown>;
}

/**
 * updatePrivateTemplate / updatePublicTemplate (unificadas por [id]).
 * El parche NUNCA incluye type/created_by/store_id (contrato .strict()).
 * Plantilla no-privada (public/system) → gate admin (espejo del WITH CHECK
 * que impide al propietario cambiar de ámbito).
 */
export async function updateTemplate(
  ctx: CostSheetTemplatesCtx,
  id: string,
  input: UpdateTemplateInput,
): Promise<void> {
  const p = updateTemplateSchema.parse(input);
  const existing = await readTemplateOrFail(ctx, id);
  if (existing.type !== 'private') {
    assertAdmin(ctx, 'actualizar la plantilla');
  }
  const update: Record<string, unknown> = {};
  if (p.name !== undefined) update.name = p.name;
  if (p.description !== undefined) update.description = p.description?.trim() || null;
  if (p.category !== undefined) update.category = p.category;
  if (p.data !== undefined) update.data = p.data;
  const { error } = await ctx.db.from('cost_sheet_templates').update(update).eq('id', id);
  if (error) throwFromPostgrest('actualizar la plantilla', error);
}

/** deletePrivateTemplate / deletePublicTemplate (unificadas por [id]). */
export async function deleteTemplate(ctx: CostSheetTemplatesCtx, id: string): Promise<void> {
  const existing = await readTemplateOrFail(ctx, id);
  if (existing.type !== 'private') {
    assertAdmin(ctx, 'eliminar la plantilla');
  }
  const { error } = await ctx.db.from('cost_sheet_templates').delete().eq('id', id);
  if (error) throwFromPostgrest('eliminar la plantilla', error);
}

/**
 * publishTemplate: private→public sobre el MISMO registro (nunca duplica).
 * La transición de visibilidad exige admin (espejo del WITH CHECK).
 */
export async function publishTemplate(
  ctx: CostSheetTemplatesCtx,
  id: string,
  input: { storeId?: string | null } = {},
): Promise<void> {
  const p = publishTemplateSchema.parse(input);
  assertAdmin(ctx, 'publicar la plantilla');
  await readTemplateOrFail(ctx, id);
  const { error } = await ctx.db
    .from('cost_sheet_templates')
    .update({ type: 'public', store_id: p.storeId ?? null })
    .eq('id', id);
  if (error) throwFromPostgrest('publicar la plantilla', error);
}

/** unpublishTemplate: public→private (mismo registro, conservando data). */
export async function unpublishTemplate(ctx: CostSheetTemplatesCtx, id: string): Promise<void> {
  unpublishTemplateSchema.parse({});
  assertAdmin(ctx, 'retirar la publicación');
  await readTemplateOrFail(ctx, id);
  const { error } = await ctx.db
    .from('cost_sheet_templates')
    .update({ type: 'private', store_id: null })
    .eq('id', id);
  if (error) throwFromPostgrest('retirar la publicación', error);
}

/** changePublicTemplateStore: cambio de ámbito de tienda (admin). */
export async function changeTemplateStore(
  ctx: CostSheetTemplatesCtx,
  id: string,
  input: { storeId: string | null },
): Promise<void> {
  const p = changeTemplateStoreSchema.parse(input);
  assertAdmin(ctx, 'cambiar la tienda de la plantilla');
  await readTemplateOrFail(ctx, id);
  const { error } = await ctx.db
    .from('cost_sheet_templates')
    .update({ store_id: p.storeId })
    .eq('id', id);
  if (error) throwFromPostgrest('cambiar la tienda de la plantilla', error);
}

/**
 * duplicateTemplate: copia «Nombre (Copia)» desde la fuente leída con el JWT
 * del usuario (RLS de SELECT decide qué se puede duplicar). La copia hereda
 * type/store_id de la fuente y created_by = sesión; la política INSERT
 * vigente decide el resto (no-admin duplicando pública → 42501, igual que
 * el flujo histórico del navegador).
 */
export async function duplicateTemplate(ctx: CostSheetTemplatesCtx, id: string): Promise<void> {
  duplicateTemplateSchema.parse({});
  const source = await readTemplateOrFail(ctx, id);
  const copy = {
    name: `${String(source.name ?? '')} (Copia)`,
    description: (source.description ?? null) as string | null,
    category: (source.category ?? null) as string | null,
    data: source.data,
    type: source.type as string,
    created_by: ctx.session.user.id,
    store_id: (source.store_id ?? null) as string | null,
  };
  const { error } = await ctx.db.from('cost_sheet_templates').insert(copy);
  if (error) throwFromPostgrest('duplicar la plantilla', error);
}
