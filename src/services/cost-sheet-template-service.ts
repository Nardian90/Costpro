/**
 * CP-PLANTILLAS-FASE2 — Servicio de plantillas de fichas de costo.
 * ============================================================================
 * Abstracción de acceso a `cost_sheet_templates` (Supabase / PostgREST).
 *
 * Por qué existe (orden FASE 2 §9): evitar concentrar la lógica de acceso,
 * validación y persistencia dentro de un único componente React
 * (CostSheetTemplateExplorer). Todos los componentes del módulo (Explorador,
 * diálogo «Guardar como Plantilla», editor) consumen ESTE servicio.
 *
 * Modelo de seguridad — la fuente de verdad es la RLS de la tabla
 * (migración 20261110120000_cp_plantillas_privadas_propietario.sql):
 *
 *   SELECT  · propietario ve sus privadas; todos ven system y las públicas
 *            autorizadas (global o tienda con has_store_access); admin ve todo.
 *   INSERT  · admin sin límites; usuario autenticado SOLO privada propia
 *            (created_by=auth.uid(), type='private', store_id NULL).
 *   UPDATE  · admin (publicar/retirar/cambiar tienda/editar públicas);
 *            propietario solo sus privadas y sin poder cambiar
 *            created_by/type/store_id (WITH CHECK).
 *   DELETE  · admin; propietario sus privadas.
 *
 * Este servicio NUNCA relaja seguridad: solo construye las peticiones y
 * traduce los errores de PostgREST a mensajes accionables en español.
 * Los filtros de cliente (eq type/created_by) son EXPLICATIVOS — la RLS
 * igualmente los aplicaría.
 */

import { supabase } from '@/lib/supabaseClient';
// PILOT-010 (Línea B): las ESCRITURAS pasan por la puerta del dominio
// /api/cost-sheet-templates** (server-side, actor = sesión). Las lecturas
// (listPrivate/listPublic/get) quedan como lecturas legítimas del navegador.
import { authHeaders } from '@/services/store-api-client';
import type { CostSheetData } from '@/types/cost-sheet';
import { logger } from '@/lib/logger';

// ── Tipos ────────────────────────────────────────────────────────────

export type CostSheetTemplateType = 'system' | 'private' | 'public';

export interface CostSheetTemplateRecord {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  data: CostSheetData;
  type: CostSheetTemplateType;
  created_by: string | null;
  store_id: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface TemplatePatch {
  name?: string;
  description?: string;
  category?: string;
  data?: CostSheetData;
}

/** Errores del servicio con semántica para la UI. */
export class TemplateServiceError extends Error {
  constructor(
    message: string,
    public readonly kind: 'permission' | 'network' | 'not-found' | 'unknown',
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'TemplateServiceError';
  }
}

// ── Utilidades internas ──────────────────────────────────────────────

/**
 * PILOT-010 (Línea B) — transporte hacia la puerta del dominio
 * `/api/cost-sheet-templates**`. Mapea los errores HTTP a TemplateServiceError
 * con los mismos kinds que la UI ya consume (permission/not-found/network).
 */
async function gateway<T>(
  método: string,
  ruta: string,
  body?: unknown,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(ruta, {
      method: método,
      headers: authHeaders(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new TemplateServiceError('Error de conexión con el servidor.', 'network', error);
  }
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as
      | { error?: unknown; code?: unknown }
      | null;
    const mensaje =
      (errBody && typeof errBody.error === 'string' && errBody.error) || `HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403) {
      throw new TemplateServiceError(mensaje, 'permission', errBody);
    }
    if (res.status === 404) {
      throw new TemplateServiceError(mensaje, 'not-found', errBody);
    }
    throw new TemplateServiceError(mensaje, 'unknown', errBody);
  }
  return (await res.json().catch(() => ({}))) as T;
}

function mapError(error: unknown, contexto: string): TemplateServiceError {
  if (error && typeof error === 'object' && 'code' in error) {
    const pgCode = String((error as { code?: unknown }).code ?? '');
    const message = String((error as { message?: unknown }).message ?? '');
    if (pgCode === '42501') {
      return new TemplateServiceError(
        'No tienes permisos para realizar esta operación con esta plantilla.',
        'permission',
        error,
      );
    }
    if (pgCode.startsWith('08') || pgCode.startsWith('57')) {
      return new TemplateServiceError('Error de conexión con el servidor.', 'network', error);
    }
    return new TemplateServiceError(`${contexto}: ${message || pgCode}`, 'unknown', error);
  }
  if (error instanceof Error && error.message.toLowerCase().includes('fetch')) {
    return new TemplateServiceError('Error de conexión con el servidor.', 'network', error);
  }
  return new TemplateServiceError(contexto, 'unknown', error);
}

function mapRow(t: Record<string, unknown>): CostSheetTemplateRecord {
  return {
    id: String(t.id),
    name: String(t.name ?? ''),
    description: t.description != null ? String(t.description) : null,
    category: t.category != null ? String(t.category) : null,
    data: t.data as CostSheetData,
    type: (t.type as CostSheetTemplateType) ?? 'private',
    created_by: t.created_by != null ? String(t.created_by) : null,
    store_id: t.store_id != null ? String(t.store_id) : null,
    created_at: t.created_at != null ? String(t.created_at) : null,
    updated_at: t.updated_at != null ? String(t.updated_at) : null,
  };
}

/** Usuario autenticado actual (Supabase). Vacío si no hay sesión. */
async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? '';
}

// ── Lectura ──────────────────────────────────────────────────────────

/**
 * Plantillas privadas del usuario autenticado guardadas en COSTPRO.
 * La RLS garantiza que solo devuelve las propias (created_by=auth.uid());
 * el eq explícito es documental y mantiene la consulta índice-amigable.
 */
export async function listPrivateTemplates(): Promise<CostSheetTemplateRecord[]> {
  try {
    const uid = await currentUserId();
    if (!uid) return [];
    const { data, error } = await supabase
      .from('cost_sheet_templates')
      .select('*')
      .eq('type', 'private')
      .eq('created_by', uid)
      .order('updated_at', { ascending: false, nullsFirst: false });
    if (error) throw error;
    return (data ?? []).map((r: Record<string, unknown>) => mapRow(r));
  } catch (error) {
    throw mapError(error, 'No se pudieron cargar tus plantillas privadas');
  }
}

/**
 * Plantillas públicas visibles para el usuario actual.
 *
 * CP-PLANTILLAS-FASE2 §3D: SIN filtro cliente por tienda — la RLS ya decide
 * (usuario normal: globales + tiendas con has_store_access; admin/superadmin:
 * todas). El filtro anterior (`store_id IS NULL OR = activeStoreId`) ocultaba
 * a los administradores plantillas de otras tiendas que sí pueden gestionar.
 */
export async function listPublicTemplates(): Promise<CostSheetTemplateRecord[]> {
  try {
    const { data, error } = await supabase
      .from('cost_sheet_templates')
      .select('*')
      .eq('type', 'public')
      .order('updated_at', { ascending: false, nullsFirst: false });
    if (error) throw error;
    return (data ?? []).map((r: Record<string, unknown>) => mapRow(r));
  } catch (error) {
    throw mapError(error, 'No se pudieron cargar las plantillas públicas');
  }
}

/** Una plantilla concreta (la RLS filtra las que el usuario no puede ver). */
export async function getTemplate(id: string): Promise<CostSheetTemplateRecord | null> {
  try {
    const { data, error } = await supabase
      .from('cost_sheet_templates')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data ? mapRow(data as Record<string, unknown>) : null;
  } catch (error) {
    throw mapError(error, 'No se pudo cargar la plantilla');
  }
}

// ── Escritura: privadas del propietario ──────────────────────────────

/**
 * Guarda una plantilla PRIVADA asociada al usuario autenticado.
 * PILOT-010 (Línea B): la escritura corre server-side por la puerta
 * (type='private', created_by=sesión, store_id=NULL — los fija el SERVIDOR,
 * exactamente lo que exige la política INSERT vigente).
 */
export async function createPrivateTemplate(input: {
  name: string;
  description?: string;
  category?: string;
  data: CostSheetData;
}): Promise<CostSheetTemplateRecord> {
  const { data } = await gateway<{ data: Record<string, unknown> }>('POST', '/api/cost-sheet-templates', {
    intent: 'private',
    name: input.name,
    description: input.description ?? null,
    category: input.category,
    data: input.data,
  });
  return mapRow(data);
}

/**
 * Actualiza una plantilla privada propia (contenido, nombre, descripción,
 * categoría). NUNCA envía type/created_by/store_id — esas columnas están
 * protegidas por el WITH CHECK de la política de propietario (y el contrato
 * .strict() de la puerta las rechaza si el body intenta colarlas).
 */
export async function updatePrivateTemplate(
  id: string,
  patch: TemplatePatch,
): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.category !== undefined) body.category = patch.category;
  if (patch.data !== undefined) body.data = patch.data;
  if (Object.keys(body).length === 0) return;
  await gateway('PATCH', `/api/cost-sheet-templates/${id}`, body);
}

/** Elimina una plantilla privada propia (confirmación en la UI). */
export async function deletePrivateTemplate(id: string): Promise<void> {
  await gateway('DELETE', `/api/cost-sheet-templates/${id}`);
}

// ── Publicación (admin/superadmin — RLS la restringe a is_admin) ─────

/**
 * Publica una plantilla existente cambiando su visibilidad con UPDATE
 * sobre el MISMO registro (nunca duplica). Requiere admin/superadmin:
 * gate isAdminLevel en la puerta + RLS como segunda barrera.
 */
export async function publishTemplate(id: string, storeId: string | null): Promise<void> {
  await gateway('POST', `/api/cost-sheet-templates/${id}/publish`, { storeId });
}

/**
 * Retira la publicación: la plantilla vuelve a ser privada de su creador.
 * Conserva id, created_by y data (mismo registro, UPDATE).
 */
export async function unpublishTemplate(id: string): Promise<void> {
  await gateway('POST', `/api/cost-sheet-templates/${id}/unpublish`, {});
}

/** Crea directamente una plantilla pública (admin; "Nueva desde Editor"). */
export async function createPublicTemplate(input: {
  name: string;
  description?: string;
  category?: string;
  data: CostSheetData;
  storeId: string | null;
}): Promise<CostSheetTemplateRecord> {
  const { data } = await gateway<{ data: Record<string, unknown> }>('POST', '/api/cost-sheet-templates', {
    intent: 'public',
    name: input.name,
    description: input.description ?? null,
    category: input.category,
    data: input.data,
    storeId: input.storeId,
  });
  return mapRow(data);
}

/** Edición de plantillas públicas (admin). */
export async function updatePublicTemplate(id: string, patch: TemplatePatch): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.category !== undefined) body.category = patch.category;
  if (patch.data !== undefined) body.data = patch.data;
  if (Object.keys(body).length === 0) return;
  await gateway('PATCH', `/api/cost-sheet-templates/${id}`, body);
}

/** Cambia el ámbito de tienda de una plantilla pública (admin). */
export async function changePublicTemplateStore(id: string, storeId: string | null): Promise<void> {
  await gateway('PATCH', `/api/cost-sheet-templates/${id}/store`, { storeId });
}

/** Elimina una plantilla pública (admin). */
export async function deletePublicTemplate(id: string): Promise<void> {
  await gateway('DELETE', `/api/cost-sheet-templates/${id}`);
}

/**
 * Duplica una plantilla. CP-PLANTILLAS-FASE2 §7A: el nombre de la copia es
 * `Nombre (Copia)` (se computa en SERVIDOR desde la fuente leída con el JWT
 * de la sesión; la política INSERT vigente decide el resto — mismo contrato
 * que la escritura histórica del navegador).
 */
export async function duplicateTemplate(template: CostSheetTemplateRecord): Promise<void> {
  await gateway('POST', `/api/cost-sheet-templates/${template.id}/duplicate`, {});
}

// ── Helper de logging (diagnóstico, sin datos sensibles) ─────────────

export function logTemplateOp(op: string, detail: Record<string, unknown> = {}): void {
  logger.info('COST_SHEET', `TEMPLATE_${op.toUpperCase()}`, detail);
}
