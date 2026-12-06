/**
 * PUERTA DE DATOS POR DOMINIO — Productos · maestro.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — Catalog Write Gateway)
 * ============================================================================
 * Operaciones del CATÁLOGO MAESTRO (identidad compartida por organización).
 *
 * QUÉ PRESERVA (reglas innegociables de la misión §4.2):
 *  · TODA escritura del maestro pasa por las MISMAS RPC certificadas
 *    (SECURITY DEFINER + guards ERR_* + auditoría por campo) que usaba el
 *    navegador — la puerta NO reimplementa su semántica, la invoca con el
 *    JWT del usuario. SKU maestro INMUTABLE (ERR_SKU_IMMUTABLE).
 *  · Creación de maestro + fila local ATÓMICA (create_master_product);
 *    carrera de SKU → ERR_MASTER_SKU_EXISTS (no se duplican maestros).
 *  · Reactivación de maestro inactivo: activate_master_product (already_active
 *    + ERR_MASTER_ARCHIVED) — política existente, sin duplicados locales.
 *  · Imagen de un producto vinculado = atributo GLOBAL del maestro (solo
 *    gobernador aplica; miembro propone) — MISMA semántica que la UI actual.
 *  · Sin service_role: JWT del usuario (RLS can_read_master_catalog y guards
 *    internos de las RPC intactos).
 *  · Conectar/desconectar tienda: NO borra productos ni historial.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { AuthenticatedSession } from '@/lib/auth-middleware';
import { getSupabaseForSession } from '@/lib/supabase-session';
import { canViewStore } from '@/lib/roles';
import { uuidRegex } from '@/validation/schemas';
import { ProductosError, CATALOG_IMAGE_MAX_BYTES } from './contracts';
import { pgError, type ProductosCtx, productosCtx as baseCtx } from './service';
import {
  searchMasterProductsSchema,
  createMasterProductGatewaySchema,
  activateMasterSchema,
  updateMasterSchema,
  proposeMasterSchema,
  reviewMasterProposalSchema,
  storeLinkActionSchema,
  masterReadsSchemas,
  type CreateMasterProductInput,
  type MasterChangesInput,
} from './contracts';

export { type ProductosCtx };
export type { MasterChangesInput } from './contracts';
export const maestroCtx = baseCtx;

function assertStoreAccess(ctx: ProductosCtx, storeId: string): void {
  if (canViewStore(ctx.session.user, storeId)) return;
  throw new ProductosError(403, 'ERR_UNAUTHORIZED', 'No tienes acceso a esta tienda');
}

function requireUuid(value: string, field: string): string {
  if (!uuidRegex.test(value)) {
    throw new ProductosError(400, 'ERR_VALIDATION', `${field} debe ser un UUID válido`);
  }
  return value;
}

// ── M1 · Búsqueda de maestros (misma RPC, mismos parámetros) ─────────────────

export interface MasterProductRow {
  id: string;
  sku: string;
  name: string;
  image_path: string | null;
  barcode: string | null;
  unit_of_measure: string | null;
  is_service: boolean;
  status: string;
  activated: boolean;
  local_product_id: string | null;
  total_count: number;
}

export async function searchMasterProducts(
  ctx: ProductosCtx,
  input: unknown,
): Promise<MasterProductRow[]> {
  const p = searchMasterProductsSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);
  const { data, error } = await ctx.db.rpc('search_master_products', {
    p_store_id: p.storeId,
    p_search: p.search,
    p_limit: 200,
    p_offset: 0,
  });
  if (error) throw pgError(error, 'No se pudo buscar en el catálogo maestro');
  const rows = (data ?? []) as MasterProductRow[];
  return p.onlyAvailable ? rows.filter((r) => r.status === 'active' && !r.activated) : rows;
}

// ── M2 · SKU en maestro (anti-duplicado, fail-open como findMasterBySku) ─────

export async function findMasterBySku(
  ctx: ProductosCtx,
  storeId: string | null,
  sku: string,
): Promise<MasterProductRow | null> {
  // Fail-open ANTES de la validación estricta (contrato del hook original):
  // sin tienda o sin SKU → null sin lanzar (el alta manual continúa).
  const cleanSku = (sku || '').trim();
  if (!storeId || !cleanSku) return null;
  requireUuid(storeId, 'storeId');
  assertStoreAccess(ctx, storeId);
  const { data, error } = await ctx.db.rpc('search_master_products', {
    p_store_id: storeId,
    p_search: cleanSku,
    p_limit: 10,
    p_offset: 0,
  });
  if (error) {
    // Fail-open silencioso como el flujo actual (ERR_STORE_NOT_CONNECTED →
    // tienda no conectada: el alta manual continúa; la unicidad la garantiza la BD).
    return null;
  }
  const rows = (data ?? []) as MasterProductRow[];
  return rows.find((r) => r.sku.toLowerCase() === cleanSku.toLowerCase()) ?? null;
}

// ── M3 · Crear maestro + fila local (misma RPC transaccional) ────────────────

export interface CreateMasterResult {
  status: string;
  master_product_id: string;
  product_id: string;
  sku: string;
}

export async function createMasterProduct(
  ctx: ProductosCtx,
  input: CreateMasterProductInput,
): Promise<CreateMasterResult> {
  const p = createMasterProductGatewaySchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const rpcArgs: Record<string, unknown> = {
    p_store_id: p.storeId,
    p_sku: p.sku,
    p_name: p.name,
    p_description: p.description ?? null,
    p_image_path: null,
    p_barcode: p.barcode ?? null,
    p_barcode_type: p.barcode_type ?? null,
    p_unit_of_measure: p.unit_of_measure || 'unidad',
    p_is_service: p.is_service === true,
    // Sin clasificación explícita se OMITE la clave (DEFAULT 'venta' de la RPC).
    ...(p.operational_class ? { p_operational_class: p.operational_class } : {}),
    p_local: {
      price: p.local?.price != null ? String(p.local.price) : '',
      price_currency: p.local?.price_currency || 'CUP',
      cost_price: p.local?.cost_price != null ? String(p.local.cost_price) : '',
      min_stock: p.local?.min_stock != null ? String(p.local.min_stock) : '',
      category: p.local?.category || '',
      supplier: p.local?.supplier || '',
    },
  };
  const { data, error } = await ctx.db.rpc('create_master_product', rpcArgs);
  if (error) throw pgError(error, 'No se pudo crear el producto maestro');
  const r = (data ?? {}) as CreateMasterResult;
  if (!r?.master_product_id) {
    throw new ProductosError(500, 'ERR_QUERY', 'La RPC no devolvió el maestro creado');
  }
  return r;
}

// ── M4 · Activar maestro en la tienda (misma RPC transaccional) ──────────────

export interface ActivateMasterResult {
  status: string;
  already_active: boolean;
  product_id: string;
}

export async function activateMasterProduct(
  ctx: ProductosCtx,
  masterId: string,
  input: unknown,
): Promise<ActivateMasterResult> {
  requireUuid(masterId, 'masterId');
  const p = activateMasterSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);

  const rpcArgs: Record<string, unknown> = {
    p_master_id: masterId,
    p_store_id: p.storeId,
  };
  if (p.operational_class !== null && p.operational_class !== undefined) {
    rpcArgs.p_operational_class = p.operational_class;
  }
  const { data, error } = await ctx.db.rpc('activate_master_product', rpcArgs);
  if (error) throw pgError(error, 'No se pudo activar el producto maestro');
  return (data ?? {}) as ActivateMasterResult;
}

// ── M5/M6 · Identidad compartida: aplicar (gobernador) o proponer ────────────

export interface UpdateMasterResult {
  status: string;
  applied: Array<{ field: string; old: string | null; new: string | null }>;
}

export interface ProposeMasterResult {
  status: string;
  proposal_id: string;
}

async function uploadMasterImage(
  ctx: ProductosCtx,
  masterId: string,
  file: File,
  naming: 'master' | 'linked-product' = 'master',
): Promise<string> {
  if (file.size > CATALOG_IMAGE_MAX_BYTES) {
    throw new ProductosError(400, 'ERR_VALIDATION', 'La imagen excede el límite de 5 MB');
  }
  const fileExt = (file.name.split('.').pop() || 'webp').toLowerCase();
  let fileName: string;
  if (naming === 'linked-product') {
    // Estrategia del panel de gobernanza (preservada): prefijo con el id de un
    // producto VINCULADO visible (RLS) — pasa la política de storage cuando la
    // tienda está desconectada del catálogo (la vía master- exige tienda
    // conectada). Sin filas vinculadas accesibles no se puede subir (igual
    // que hoy: «Activa primero el producto en una tienda…»).
    const { data, error: readErr } = await ctx.db
      .from('products')
      .select('id')
      .eq('master_product_id', masterId)
      .limit(1);
    if (readErr) throw pgError(readErr, 'No se pudo verificar un producto vinculado');
    const linkedId = (data ?? [])[0]?.id as string | undefined;
    if (!linkedId) {
      throw new ProductosError(
        409,
        'ERR_NO_LINKED_PRODUCT',
        'Activa primero el producto en una tienda para poder subir una imagen compartida.',
      );
    }
    fileName = `${linkedId}-${crypto.randomUUID()}.${fileExt}`;
  } else {
    // Política de storage: prefijo master-<uuid del maestro> + tienda conectada.
    fileName = `master-${masterId}-${crypto.randomUUID()}.${fileExt}`;
  }
  const { error } = await ctx.db.storage
    .from('product-images')
    .upload(fileName, file, { cacheControl: 'public, max-age=31536000, immutable' });
  if (error) throw pgError(error, 'No se pudo subir la imagen compartida');
  return fileName;
}

/** Sube (si hay archivo) y APLICA los cambios de identidad en UNA llamada RPC. */
export async function updateMasterIdentity(
  ctx: ProductosCtx,
  masterId: string,
  input: {
    originStoreId?: string | null;
    changes: MasterChangesInput;
    file?: File | null;
    naming?: 'master' | 'linked-product';
  },
): Promise<UpdateMasterResult> {
  requireUuid(masterId, 'masterId');
  const p = updateMasterSchema.parse({ originStoreId: input.originStoreId ?? null, changes: input.changes });

  let uploadedFileName: string | null = null;
  let changes = p.changes;
  if (input.file) {
    uploadedFileName = await uploadMasterImage(ctx, masterId, input.file, input.naming ?? 'master');
    changes = { ...changes, image_path: uploadedFileName };
  }
  if (Object.keys(changes).length === 0 && !uploadedFileName) {
    throw new ProductosError(400, 'ERR_VALIDATION', 'Sin cambios que aplicar');
  }

  const { data, error } = await ctx.db.rpc('update_master_product', {
    p_master_id: masterId,
    p_changes: changes,
    p_origin_store_id: p.originStoreId ?? null,
  });
  if (error) {
    // Compensación: no dejar el archivo subido huérfano (mismo patrón de la UI).
    if (uploadedFileName) {
      try { await ctx.db.storage.from('product-images').remove([uploadedFileName]); } catch { /* best-effort */ }
    }
    throw pgError(error, 'No se pudo actualizar la identidad compartida');
  }
  return (data ?? {}) as UpdateMasterResult;
}

/** Sube (si hay archivo) y PROPONE los cambios (miembro de tienda conectada). */
export async function proposeMasterIdentity(
  ctx: ProductosCtx,
  masterId: string,
  input: {
    originStoreId: string;
    changes: MasterChangesInput;
    file?: File | null;
    naming?: 'master' | 'linked-product';
  },
): Promise<ProposeMasterResult> {
  requireUuid(masterId, 'masterId');
  const p = proposeMasterSchema.parse({ originStoreId: input.originStoreId, changes: input.changes });

  let uploadedFileName: string | null = null;
  let changes = p.changes;
  if (input.file) {
    uploadedFileName = await uploadMasterImage(ctx, masterId, input.file, input.naming ?? 'master');
    changes = { ...changes, image_path: uploadedFileName };
  }
  if (Object.keys(changes).length === 0 && !uploadedFileName) {
    throw new ProductosError(400, 'ERR_VALIDATION', 'Sin cambios que proponer');
  }

  const { data, error } = await ctx.db.rpc('propose_master_change', {
    p_master_id: masterId,
    p_changes: changes,
    p_origin_store_id: p.originStoreId,
  });
  if (error) {
    if (uploadedFileName) {
      try { await ctx.db.storage.from('product-images').remove([uploadedFileName]); } catch { /* best-effort */ }
    }
    throw pgError(error, 'No se pudo proponer el cambio de identidad');
  }
  return (data ?? {}) as ProposeMasterResult;
}

// ── M7 · Revisar propuesta (gobernador) ──────────────────────────────────────

export async function reviewMasterProposal(
  ctx: ProductosCtx,
  proposalId: string,
  input: unknown,
): Promise<{ status: string; decision?: string }> {
  requireUuid(proposalId, 'proposalId');
  const p = reviewMasterProposalSchema.parse(input);
  const { data, error } = await ctx.db.rpc('review_master_proposal', {
    p_proposal_id: proposalId,
    p_decision: p.decision,
    p_note: p.note ?? '',
  });
  if (error) throw pgError(error, 'No se pudo revisar la propuesta');
  return (data ?? {}) as { status: string; decision?: string };
}

// ── M8/M9 · Enlace tienda↔catálogo (gobernador; sin borrar datos) ────────────

export async function storeLinkAction(
  ctx: ProductosCtx,
  input: unknown,
): Promise<{ status: string; already_connected?: boolean }> {
  const p = storeLinkActionSchema.parse(input);
  assertStoreAccess(ctx, p.storeId);
  if (p.action === 'connect') {
    const { data, error } = await ctx.db.rpc('connect_store_catalog', { p_store_id: p.storeId });
    if (error) throw pgError(error, 'No se pudo conectar la tienda al catálogo');
    return (data ?? {}) as { status: string; already_connected?: boolean };
  }
  const { data, error } = await ctx.db.rpc('disconnect_store_catalog', {
    p_store_id: p.storeId,
    p_reason: p.reason ?? '',
  });
  if (error) throw pgError(error, 'No se pudo desconectar la tienda del catálogo');
  return (data ?? {}) as { status: string };
}

// ── M11–M17 · Lecturas del maestro (mismas tablas, misma RLS) ────────────────

export interface CatalogStoreLink {
  id: string;
  tenant_id: string;
  store_id: string;
  status: 'connected' | 'disconnected';
  connected_at: string | null;
  disconnected_at: string | null;
  reason: string | null;
}

export async function getStoreLink(ctx: ProductosCtx, storeId: string): Promise<CatalogStoreLink | null> {
  const p = masterReadsSchemas.storeLink.parse({ storeId });
  assertStoreAccess(ctx, p.storeId);
  const { data, error } = await ctx.db
    .from('catalog_store_links')
    .select('id, tenant_id, store_id, status, connected_at, disconnected_at, reason')
    .eq('store_id', p.storeId)
    .maybeSingle();
  if (error) throw pgError(error, 'No se pudo leer el enlace del catálogo');
  return (data as CatalogStoreLink) ?? null;
}

export interface MasterIdentityData {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  image_path: string | null;
}

export async function getMasterIdentity(ctx: ProductosCtx, masterId: string): Promise<MasterIdentityData | null> {
  const p = masterReadsSchemas.masterIdentity.parse({ masterId });
  const { data, error } = await ctx.db
    .from('master_products')
    .select('id, sku, name, description, image_path')
    .eq('id', p.masterId)
    .maybeSingle();
  if (error) throw pgError(error, 'No se pudo leer la identidad del maestro');
  return (data as MasterIdentityData) ?? null;
}

export async function getOrgCatalogLinks(ctx: ProductosCtx, tenantId: string): Promise<CatalogStoreLink[]> {
  const p = masterReadsSchemas.orgLinks.parse({ tenantId });
  const { data, error } = await ctx.db
    .from('catalog_store_links')
    .select('id, tenant_id, store_id, status, connected_at, disconnected_at, reason')
    .eq('tenant_id', p.tenantId);
  if (error) throw pgError(error, 'No se pudieron leer los enlaces de la organización');
  return (data ?? []) as CatalogStoreLink[];
}

export interface MasterProductOrgRow {
  id: string;
  sku: string;
  name: string;
  image_path: string | null;
  barcode: string | null;
  unit_of_measure: string | null;
  is_service: boolean;
  status: string;
  created_at: string | null;
}

export async function getOrgMasterProducts(
  ctx: ProductosCtx,
  tenantId: string,
  search = '',
): Promise<MasterProductOrgRow[]> {
  const p = masterReadsSchemas.masterProductsOrg.parse({ tenantId, search });
  let q = ctx.db
    .from('master_products')
    .select('id, sku, name, image_path, barcode, unit_of_measure, is_service, status, created_at')
    .eq('tenant_id', p.tenantId)
    .order('sku')
    .limit(200);
  const clean = (p.search || '').trim();
  if (clean) q = q.or(`sku.ilike.${clean}*,name.ilike.%${clean}%`);
  const { data, error } = await q;
  if (error) throw pgError(error, 'No se pudo leer el inventario maestro');
  return (data ?? []) as MasterProductOrgRow[];
}

export interface MasterProposal {
  id: string;
  master_product_id: string;
  tenant_id: string;
  changes: MasterChangesInput;
  status: 'pending' | 'approved' | 'rejected';
  review_note: string | null;
  created_at: string;
}

export async function getMasterProposals(ctx: ProductosCtx, tenantId: string): Promise<MasterProposal[]> {
  const p = masterReadsSchemas.masterProposals.parse({ tenantId });
  const { data, error } = await ctx.db
    .from('master_change_proposals')
    .select('id, master_product_id, tenant_id, changes, status, review_note, created_at')
    .eq('tenant_id', p.tenantId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw pgError(error, 'No se pudieron leer las propuestas');
  return (data ?? []) as MasterProposal[];
}

export async function isCatalogGovernor(ctx: ProductosCtx, tenantId: string): Promise<boolean> {
  const p = masterReadsSchemas.isGovernor.parse({ tenantId });
  const { data, error } = await ctx.db.rpc('is_catalog_governor', {
    p_tenant_id: p.tenantId,
    p_user_id: ctx.session.user.id,
  });
  if (error) return false; // fail-closed, como el hook actual
  return data === true;
}

export interface LinkedImageRow {
  id: string;
  name: string;
  image_url: string | null;
  store_id: string | null;
}

export async function getMasterLinkedImages(ctx: ProductosCtx, masterId: string): Promise<LinkedImageRow[]> {
  const p = masterReadsSchemas.linkedImages.parse({ masterId });
  const { data, error } = await ctx.db
    .from('products')
    .select('id, name, image_url, store_id')
    .eq('master_product_id', p.masterId)
    .limit(20);
  if (error) throw pgError(error, 'No se pudieron leer las imágenes vinculadas');
  return (data ?? []) as LinkedImageRow[];
}
