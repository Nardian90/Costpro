/**
 * PUERTA DE DATOS POR DOMINIO — Clasificador Maestro de Partes · service.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-009, Línea B)
 * ============================================================================
 * «VALIDAR → AUTORIZAR → EJECUTAR → DEVOLVER» para las 9 escrituras del
 * dominio que antes salían del navegador.
 *
 * ESTRATEGIA DE EJECUCIÓN (dos vías, una por clase de ACL):
 *
 *  1) JWT DE LA SESIÓN (patrón PILOT-008 roles): create/update/activate/
 *     consolidate/connect/disconnect/incorporate/createSupplierLocal. Estas
 *     RPC tienen GRANT EXECUTE para `authenticated` y resuelven el actor con
 *     `auth.uid()` — el JWT del usuario lo proporciona naturalmente y RLS
 *     sigue activa como segunda barrera. Ninguna identidad viaja en el body.
 *
 *  2) service_role + VERIFICACIÓN PREVIA COMPLETA (patrón B-8 pos-undo):
 *     delete_master_party. Desde 20261124120400 la ACL es
 *     REVOKE … FROM authenticated (solo postgres+service_role). La puerta
 *     ejecuta con service_role PERO la decisión se toma ANTES, en servidor,
 *     con las MISMAS funciones normativas de la RPC (is_catalog_governor /
 *     is_party_store_connected / is_admin_check / has_store_role_as —
 *     llamadas con el actor de la sesión, cero divergencia) y la ejecución
 *     lleva p_user_id = session.user.id: la RPC re-valida identidad →
 *     pertenencia (tenant) → conectividad → rol → historial, y audita
 *     DELETE_MASTER_PARTY con el actor real.
 *
 * REGLAS INNEGOCIABLES:
 *  · Actor SIEMPRE de la sesión. Contratos .strict() sin user_id/tenant.
 *  · storeId/originStoreId = selectores de recurso: membresía/rol verificados
 *    en servidor antes de ejecutar (espejo canManageStore/canViewStore);
 *    la RPC re-valida todo con el actor real (última barrera, carreras incluidas).
 *  · Sin confirmaciones falsas: error de RPC → PartiesError estable; éxito →
 *    resultado explícito de la RPC.
 *
 * QUÉ NO ES
 *  - No redefine la semántica del clasificador (identidad maestra, filas
 *    locales, trazabilidad party_change_log, gobernador, R-15 duplicados).
 *  - No toca lecturas (search_master_parties / party_store_links /
 *    party_change_log siguen por RLS en el hook).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { getSupabaseAdminSafe } from '@/lib/supabase-admin';
import { canManageStore, canViewStore } from '@/lib/roles';
import { logger } from '@/lib/logger';
import {
  PartiesError,
  type CreateMasterPartyInput,
  type CreateMasterPartyResult,
  type UpdateMasterPartyInput,
  type UpdateMasterPartyResult,
  type DeleteMasterPartyInput,
  type DeleteMasterPartyResult,
  type ActivateMasterPartyInput,
  type ActivateMasterPartyResult,
  type ConsolidateLocalPartyInput,
  type ConsolidateLocalPartyResult,
  type ConnectPartyCatalogInput,
  type DisconnectPartyCatalogInput,
  type IncorporateStorePartiesInput,
  type CreateSupplierLocalInput,
  type CreateSupplierLocalResult,
} from './contracts';

// ─────────────────────────────────────────────────────────────────────────────
// Guard server-only (runtime): este módulo jamás corre en navegador.
// ─────────────────────────────────────────────────────────────────────────────
if (typeof window !== 'undefined' && process.env.VITEST !== 'true') {
  throw new Error(
    '[server/parties] Este servicio es exclusivamente server-side. ' +
    'Importarlo desde código de navegador está prohibido (PILOT-009 §3).',
  );
}

export interface PartiesCtx {
  session: AuthenticatedSession;
  /** Cliente Supabase con el JWT del usuario (RLS activa). */
  db: SupabaseClient;
}

export function partiesCtx(session: AuthenticatedSession): PartiesCtx {
  return { session, db: getSupabaseForSession(session) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Traducción de errores PostgREST → PartiesError estable
// ─────────────────────────────────────────────────────────────────────────────

const ERROR_MAP: Array<{ match: string; status: number; message: string }> = [
  { match: 'ERR_PARTY_NOT_FOUND', status: 404, message: 'El tercero no existe (otro usuario pudo eliminarlo).' },
  { match: 'ERR_PARTY_HAS_HISTORY', status: 409, message: 'El tercero tiene operaciones históricas: solo puede desactivarse, no eliminarse.' },
  { match: 'ERR_PARTY_CODE_EXISTS', status: 409, message: 'Ese código ya existe en el clasificador de la organización.' },
  { match: 'ERR_PARTY_TAX_ID_EXISTS', status: 409, message: 'Esa identificación fiscal ya pertenece a otro tercero de la organización.' },
  { match: 'ERR_PARTY_NAME_REQUIRED', status: 400, message: 'El nombre es obligatorio.' },
  { match: 'ERR_PARTY_KIND_REQUIRED', status: 400, message: 'Marca al menos un rol: cliente o proveedor.' },
  { match: 'ERR_PARTY_EMAIL_INVALID', status: 400, message: 'Correo electrónico inválido.' },
  { match: 'ERR_PARTY_CODE_REQUIRED', status: 400, message: 'El código es obligatorio en el clasificador compartido.' },
  { match: 'ERR_PARTY_STATUS_INVALID', status: 400, message: 'Estado no admitido.' },
  { match: 'ERR_PARTY_TYPE_INVALID', status: 400, message: 'Tipo de persona no admitido.' },
  { match: 'ERR_STORE_NOT_CONNECTED', status: 403, message: 'La tienda no está conectada al clasificador de la organización.' },
  { match: 'ERR_STORE_NOT_FOUND', status: 404, message: 'La tienda no existe.' },
  { match: 'ERR_TENANT_MISMATCH', status: 403, message: 'La tienda no pertenece a la organización del registro.' },
  { match: 'ERR_UNAUTHENTICATED', status: 401, message: 'Sesión expirada: vuelve a entrar.' },
  { match: 'ERR_UNAUTHORIZED', status: 403, message: 'No tienes permiso para esta operación.' },
  { match: 'ERR_SUPPLIER_NAME_REQUIRED', status: 400, message: 'El nombre del proveedor es obligatorio.' },
  { match: 'ERR_SUPPLIER_DUPLICATE_SUSPECTED', status: 409, message: 'Sospecha de proveedor duplicado: confirma explícitamente para crearlo.' },
  { match: 'ERR_NO_ACTIVE_STORE', status: 400, message: 'No hay tienda activa.' },
];

function rpcError(error: { message?: string }, fallback: string): PartiesError {
  const msg = error.message || '';
  for (const e of ERROR_MAP) {
    if (msg.includes(e.match)) {
      // El MENSAJE ORIGINAL viaja intacto: conserva el código ERR_* (que la
      // UI detecta con translateClassifierError) y el contexto accionable
      // (p. ej. los CANDIDATOS de ERR_SUPPLIER_DUPLICATE_SUSPECTED que
      // alimentan la confirmación explícita R-15). El texto humano fijo es
      // solo fallback cuando el servidor no aportó mensaje.
      return new PartiesError(e.status, e.match, msg || e.message);
    }
  }
  return new PartiesError(500, 'ERR_QUERY', msg || fallback);
}

/** Ejecuta una RPC con el cliente indicado y traduce errores. */
async function callRpc<T>(
  db: SupabaseClient,
  name: string,
  args: Record<string, unknown>,
  fallback: string,
): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw rpcError(error, fallback);
  return data as T;
}

// ─────────────────────────────────────────────────────────────────────────────
// Autorización (espejos server-side; la RPC re-valida con el actor real)
// ─────────────────────────────────────────────────────────────────────────────

function assertCanManage(ctx: PartiesCtx, storeId: string, what: string): void {
  // create/activate exigen (is_admin_check O has_store_role_as admin/manager/
  // encargado) dentro de la RPC — canManageStore es su espejo exacto.
  if (canManageStore(ctx.session.user, storeId)) return;
  throw new PartiesError(403, 'ERR_UNAUTHORIZED', `No tienes permiso para ${what} en esta tienda.`);
}

function assertCanAccess(ctx: PartiesCtx, storeId: string, what: string): void {
  // Operaciones de gobernador: la RPC exige is_catalog_governor; la puerta
  // verifica al MENOS membresía activa de la tienda (canViewStore ≡
  // has_store_access_as) para cortar cross-store antes de tocar la RPC.
  if (canViewStore(ctx.session.user, storeId)) return;
  throw new PartiesError(403, 'ERR_UNAUTHORIZED', `No tienes acceso a la tienda para ${what}.`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 1) create_master_party — JWT de sesión
// ─────────────────────────────────────────────────────────────────────────────

export async function createMasterParty(
  ctx: PartiesCtx,
  input: CreateMasterPartyInput,
): Promise<CreateMasterPartyResult> {
  assertCanManage(ctx, input.storeId, 'crear terceros');
  return callRpc(ctx.db, 'create_master_party', {
    p_store_id: input.storeId,
    p_code: input.code || null,
    p_name: input.name,
    p_address: input.address || null,
    p_phone: input.phone || null,
    p_email: input.email || null,
    p_tax_id: input.taxId || null,
    p_party_type: input.partyType || 'natural',
    p_is_client: input.isClient ?? true,
    p_is_supplier: input.isSupplier ?? false,
    p_notes: input.notes || null,
    p_ci: input.ci || null,
  }, 'No se pudo crear el tercero');
}

// ─────────────────────────────────────────────────────────────────────────────
// 2) update_master_party — JWT de sesión
// ─────────────────────────────────────────────────────────────────────────────

export async function updateMasterParty(
  ctx: PartiesCtx,
  partyId: string,
  input: UpdateMasterPartyInput,
): Promise<UpdateMasterPartyResult> {
  // La RPC autoriza: governor O (tienda origen misma tenant + conectada +
  // is_admin/has_store_role_as). La puerta exige membresía ACTIVA de la
  // tienda de origen cuando se declara (defense in depth anti cross-store).
  if (input.originStoreId) {
    assertCanAccess(ctx, input.originStoreId, 'editar terceros');
  }
  return callRpc(ctx.db, 'update_master_party', {
    p_party_id: partyId,
    p_changes: input.changes,
    p_origin_store_id: input.originStoreId ?? null,
  }, 'No se pudo actualizar el tercero');
}

// ─────────────────────────────────────────────────────────────────────────────
// 3) delete_master_party — service_role + VERIFICACIÓN PREVIA COMPLETA
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Eliminación de tercero maestro. La ACL (20261124120400) revoca EXECUTE a
 * authenticated → ejecución con service_role. La DECISIÓN se toma en servidor
 * ANTES de ejecutar, replicando la autorización de la RPC con las MISMAS
 * funciones normativas y el actor de la sesión:
 *
 *   a) Pertenencia del recurso: el tercero se lee de master_parties (404 si
 *      no existe) — su tenant_id NUNCA llega del cliente.
 *   b) Gobernador: is_catalog_governor(tenant, actor) vía función normativa.
 *   c) Si no es gobernador: se exige tienda de origen; su tenant debe
 *      coincidir con el del tercero (ERR_TENANT_MISMATCH); la tienda debe
 *      estar conectada al clasificador (is_party_store_connected); y el
 *      actor debe ser admin global o admin/manager/encargado EN ESA TIENDA
 *      (is_admin_check / has_store_role_as).
 *   d) Ejecución: delete_master_party(p_party_id, p_origin_store_id,
 *      p_user_id = session.user.id). La RPC re-valida TODO (carreras) +
 *      guard de historial (ERR_PARTY_HAS_HISTORY) + auditoría con actor real.
 *
 * El actor procede EXCLUSIVAMENTE de session.user.id — ningún campo del body
 * puede sustituirlo (contrato .strict()).
 */
export async function deleteMasterParty(
  ctx: PartiesCtx,
  partyId: string,
  input: DeleteMasterPartyInput,
): Promise<DeleteMasterPartyResult> {
  const actorId = ctx.session.user.id;
  const admin = getSupabaseAdminSafe();
  if (!admin) {
    throw new PartiesError(500, 'CONFIG_ERROR', 'Configuración del servidor incompleta');
  }

  // a) Pertenencia del recurso — leído de la DB, nunca del cliente.
  const { data: party, error: partyErr } = await admin
    .from('master_parties')
    .select('id, tenant_id, code, name')
    .eq('id', partyId)
    .single();
  if (partyErr || !party) {
    throw new PartiesError(404, 'ERR_PARTY_NOT_FOUND', 'El tercero no existe (otro usuario pudo eliminarlo).');
  }

  // b) Gobernador de la organización (función normativa, actor de la sesión).
  const { data: isGovernor, error: govErr } = await admin.rpc('is_catalog_governor', {
    p_tenant_id: party.tenant_id,
    p_user_id: actorId,
  });
  if (govErr) {
    logger.error('DATABASE', 'PARTIES_DELETE_GOVERNOR_CHECK_FAILED', { partyId, error: govErr.message });
    throw new PartiesError(500, 'ERR_QUERY', 'No se pudo verificar la autorización');
  }

  // c) Sin gobernador → exigir tienda de origen válida + conectada + rol.
  if (isGovernor !== true) {
    if (!input.originStoreId) {
      throw new PartiesError(403, 'ERR_UNAUTHORIZED', 'Se requiere tienda de origen para eliminar terceros.');
    }
    // Membresía activa de la tienda declarada (defense in depth).
    assertCanAccess(ctx, input.originStoreId, 'eliminar terceros');

    const { data: store, error: storeErr } = await admin
      .from('stores')
      .select('id, tenant_id')
      .eq('id', input.originStoreId)
      .single();
    if (storeErr || !store) {
      throw new PartiesError(404, 'ERR_STORE_NOT_FOUND', 'La tienda no existe.');
    }
    if (store.tenant_id !== party.tenant_id) {
      throw new PartiesError(403, 'ERR_TENANT_MISMATCH', 'La tienda no pertenece a la organización del tercero.');
    }

    const { data: connected, error: connErr } = await admin.rpc('is_party_store_connected', {
      p_tenant_id: party.tenant_id,
      p_store_id: input.originStoreId,
    });
    if (connErr) {
      logger.error('DATABASE', 'PARTIES_DELETE_CONNECTED_CHECK_FAILED', { partyId, error: connErr.message });
      throw new PartiesError(500, 'ERR_QUERY', 'No se pudo verificar la conexión del clasificador');
    }
    if (connected !== true) {
      throw new PartiesError(403, 'ERR_STORE_NOT_CONNECTED', 'La tienda no está conectada al clasificador de la organización.');
    }

    // Rol: admin global O admin/manager/encargado EN ESA TIENDA (espejo).
    if (!canManageStore(ctx.session.user, input.originStoreId)) {
      throw new PartiesError(403, 'ERR_UNAUTHORIZED', 'Sin permiso de eliminación de terceros en la tienda.');
    }
  }

  // d) Ejecución con service_role + actor de la sesión. La RPC re-valida
  //    identidad → tenant → conectividad → rol → historial, y audita.
  const result = await callRpc<DeleteMasterPartyResult>(
    admin,
    'delete_master_party',
    {
      p_party_id: partyId,
      p_origin_store_id: input.originStoreId ?? null,
      p_user_id: actorId,
    },
    'No se pudo eliminar el tercero',
  );

  logger.info('DATABASE', 'PARTY_DELETED', { partyId, userId: actorId });
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4) activate_master_party — JWT de sesión
// ─────────────────────────────────────────────────────────────────────────────

export async function activateMasterParty(
  ctx: PartiesCtx,
  partyId: string,
  input: ActivateMasterPartyInput,
): Promise<ActivateMasterPartyResult> {
  assertCanManage(ctx, input.storeId, 'activar terceros compartidos');
  return callRpc(ctx.db, 'activate_master_party', {
    p_party_id: partyId,
    p_store_id: input.storeId,
  }, 'No se pudo activar el tercero');
}

// ─────────────────────────────────────────────────────────────────────────────
// 5) consolidate_local_party — JWT de sesión
// ─────────────────────────────────────────────────────────────────────────────

export async function consolidateLocalParty(
  ctx: PartiesCtx,
  input: ConsolidateLocalPartyInput,
): Promise<ConsolidateLocalPartyResult> {
  // La RPC (20261124120400) autoriza con el actor de la sesión (p_user_id
  // null → auth.uid()). Contrato estricto: sin identidad del navegador.
  return callRpc(ctx.db, 'consolidate_local_party', {
    p_kind: input.kind,
    p_local_id: input.localId,
    p_mode: input.mode,
    p_master_party_id: input.masterPartyId ?? null,
    p_user_id: null, // actor = auth.uid() (sesión del usuario)
  }, 'No se pudo consolidar el tercero local');
}

// ─────────────────────────────────────────────────────────────────────────────
// 6/7/8) Gobernador del clasificador — JWT de sesión
// ─────────────────────────────────────────────────────────────────────────────

export async function connectPartyCatalog(
  ctx: PartiesCtx,
  input: ConnectPartyCatalogInput,
): Promise<{ status: string; connected: boolean }> {
  assertCanAccess(ctx, input.storeId, 'conectar el clasificador');
  return callRpc(ctx.db, 'connect_party_catalog', {
    p_store_id: input.storeId,
  }, 'No se pudo conectar el clasificador');
}

export async function disconnectPartyCatalog(
  ctx: PartiesCtx,
  input: DisconnectPartyCatalogInput,
): Promise<{ status: string; connected: boolean }> {
  assertCanAccess(ctx, input.storeId, 'desconectar el clasificador');
  return callRpc(ctx.db, 'disconnect_party_catalog', {
    p_store_id: input.storeId,
    p_reason: input.reason ?? '',
  }, 'No se pudo desconectar el clasificador');
}

export async function incorporateStoreParties(
  ctx: PartiesCtx,
  input: IncorporateStorePartiesInput,
): Promise<{
  status: string;
  dry_run: boolean;
  linked_existing_masters: number;
  created_masters: number;
  conflicts: number;
  conflict_rows: Array<{ table: string; local_id: string; name: string; conflict_code: string }>;
}> {
  assertCanAccess(ctx, input.storeId, 'incorporar terceros al maestro');
  return callRpc(ctx.db, 'incorporate_store_parties_to_master', {
    p_store_id: input.storeId,
    p_dry_run: input.dryRun ?? false,
  }, 'No se pudo incorporar los terceros al maestro');
}

// ─────────────────────────────────────────────────────────────────────────────
// 9) create_supplier_local — JWT de sesión (alta local + guard R-15)
// ─────────────────────────────────────────────────────────────────────────────

export async function createSupplierLocal(
  ctx: PartiesCtx,
  input: CreateSupplierLocalInput,
): Promise<CreateSupplierLocalResult> {
  // La RPC autoriza: is_admin_check O has_store_access_as(actor, storeId) —
  // canViewStore es el espejo exacto (cualquier miembro activo puede dar de
  // alta proveedores locales; el guard R-15 de duplicados vive en la RPC).
  assertCanAccess(ctx, input.storeId, 'crear proveedores locales');
  return callRpc(ctx.db, 'create_supplier_local', {
    p_store_id: input.storeId,
    p_name: input.name,
    p_tax_id: input.taxId || null,
    p_phone: input.phone || null,
    p_email: input.email || null,
    p_address: input.address || null,
    p_notes: input.notes || null,
    p_confirm_duplicate: input.confirmDuplicate ?? false,
    p_duplicate_reason: input.duplicateReason || null,
  }, 'No se pudo crear el proveedor');
}

// ─────────────────────────────────────────────────────────────────────────────
// Traducción HTTP (rutas delgadas)
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from 'next/server';

export function partiesErrorResponse(e: unknown): NextResponse {
  if (e instanceof PartiesError) {
    return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
  }
  logger.error('DATABASE', 'PARTIES_GATEWAY_UNEXPECTED_ERROR', {
    error: e instanceof Error ? e.message : String(e),
  });
  return NextResponse.json({ error: 'INTERNAL_ERROR', message: 'Error inesperado' }, { status: 500 });
}
