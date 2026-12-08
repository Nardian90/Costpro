/**
 * PUERTA DE DATOS POR DOMINIO — Clasificador Maestro de Partes · contracts.ts
 * (ADNEGOCIO-ARCH-INVENTORY-PILOT-009, Línea B)
 * ============================================================================
 * Contratos Zod ESTRICTOS de las 9 escrituras del dominio que antes salían
 * del navegador (useClassifier + alta local de proveedores).
 *
 * Reglas innegociables:
 *  · El navegador NO puede enviar identidad, membresía ni privilegios: el
 *    actor SIEMPRE es la sesión autenticada (withAuth). Ningún contrato
 *    acepta user_id/actor/tenant.
 *  · `storeId`/`originStoreId` son SELECTORES DE RECURSO: la puerta verifica
 *    membresía/rol antes de ejecutar y la RPC certificada re-valida con el
 *    actor real (última barrera). Un storeId ajeno → 403, nunca ejecución.
 *  · `changes` (update_master_party) se restringe a la whitelist EXACTA de
 *    fn_party_apply_changes (code…notes): campos fuera de la lista → 400
 *    (la RPC los ignora silenciosamente; la puerta no deja pasar ruido).
 *  · Toda la semántica de negocio (unicidad, historial, vinculación,
 *    gobernador, conectividad del clasificador) vive en las RPC certificadas
 *    (migraciones 20261105130000/5130100/20261124120400) — la puerta NO la
 *    duplica: valida, autoriza, ejecuta y traduce errores.
 */
import { z } from 'zod';
import { uuidRegex } from '@/validation/schemas';

/** Error estable del dominio (traducido a HTTP por http.ts). */
export class PartiesError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PartiesError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Constantes (espejo de los contratos históricos de la UI — no se inventan)
// ─────────────────────────────────────────────────────────────────────────────

/** Whitelist EXACTA de fn_party_apply_changes (update_master_party). */
export const PARTY_CHANGEABLE_FIELDS = [
  'code', 'name', 'address', 'phone', 'email', 'tax_id',
  'party_type', 'is_client', 'is_supplier', 'status', 'notes',
] as const;

export type PartyChangeableField = (typeof PARTY_CHANGEABLE_FIELDS)[number];

/** Límites de la UI histórica (MasterPartyForm/ClientesProveedoresView). */
export const PARTY_NAME_MAX = 200;
export const PARTY_CODE_MAX = 40;
export const PARTY_TEXT_MAX = 300;
export const PARTY_REASON_MAX = 300;

// ─────────────────────────────────────────────────────────────────────────────
// Esquemas de entrada
// ─────────────────────────────────────────────────────────────────────────────

const optionalText = (max: number) =>
  z.string().trim().max(max).optional();

/** Alta de tercero maestro (create_master_party). */
export const createMasterPartySchema = z.object({
  storeId: z.string().regex(uuidRegex, 'storeId inválido'),
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(PARTY_NAME_MAX),
  code: optionalText(PARTY_CODE_MAX),
  address: optionalText(PARTY_TEXT_MAX),
  phone: optionalText(60),
  email: z.string().trim().email('Correo electrónico inválido').max(200).optional(),
  taxId: optionalText(60),
  partyType: z.enum(['natural', 'juridica']).optional(),
  isClient: z.boolean().optional(),
  isSupplier: z.boolean().optional(),
  notes: optionalText(2000),
  ci: optionalText(40),
}).strict();

/** Edición con trazabilidad (update_master_party). `partyId` va en el path. */
export const updateMasterPartySchema = z.object({
  originStoreId: z.string().regex(uuidRegex).optional(),
  // Record de strings con refine de whitelist (z.record(z.enum(...)) exigiría
  // TODAS las claves del enum — no es la semántica de edición parcial).
  changes: z.record(
    z.string(),
    z.union([z.string().trim().max(500), z.boolean(), z.null()]),
  )
    .refine((c) => Object.keys(c).length > 0, {
      message: 'Debe proporcionar al menos un campo a actualizar',
    })
    .refine(
      (c) => Object.keys(c).every((k) => (PARTY_CHANGEABLE_FIELDS as readonly string[]).includes(k)),
      { message: `Campo no editable — permitidos: ${PARTY_CHANGEABLE_FIELDS.join(', ')}` },
    ),
}).strict();

/** Eliminación (delete_master_party — vía service_role con verificación
 *  server-side completa). `partyId` va en el path. */
export const deleteMasterPartySchema = z.object({
  originStoreId: z.string().regex(uuidRegex).optional(),
}).strict();

/** Activación en la tienda activa (activate_master_party). Path: partyId. */
export const activateMasterPartySchema = z.object({
  storeId: z.string().regex(uuidRegex, 'storeId inválido'),
}).strict();

/** Consolidación Local → Maestro (consolidate_local_party). */
export const consolidateLocalPartySchema = z.object({
  kind: z.enum(['supplier', 'customer']),
  localId: z.string().regex(uuidRegex),
  mode: z.enum(['link', 'promote']),
  masterPartyId: z.string().regex(uuidRegex).nullable().optional(),
}).strict();

/** Conectar tienda al clasificador (connect_party_catalog — gobernador). */
export const connectPartyCatalogSchema = z.object({
  storeId: z.string().regex(uuidRegex),
}).strict();

/** Desconectar tienda del clasificador (disconnect_party_catalog — gobernador). */
export const disconnectPartyCatalogSchema = z.object({
  storeId: z.string().regex(uuidRegex),
  reason: z.string().trim().max(PARTY_REASON_MAX).optional(),
}).strict();

/** Incorporar registros locales al maestro (incorporate_store_parties_to_master). */
export const incorporateStorePartiesSchema = z.object({
  storeId: z.string().regex(uuidRegex),
  dryRun: z.boolean().optional(),
}).strict();

/** Alta local de proveedor (create_supplier_local — guard R-15 de duplicados). */
export const createSupplierLocalSchema = z.object({
  storeId: z.string().regex(uuidRegex, 'storeId inválido'),
  name: z.string().trim().min(1, 'El nombre del proveedor es obligatorio').max(PARTY_NAME_MAX),
  taxId: optionalText(60),
  phone: optionalText(60),
  email: z.string().trim().email('Correo electrónico inválido').max(200).optional(),
  address: optionalText(PARTY_TEXT_MAX),
  notes: optionalText(2000),
  confirmDuplicate: z.boolean().optional(),
  duplicateReason: optionalText(PARTY_REASON_MAX),
}).strict();

/** Identificador de recurso (path param). */
export const partyIdParamSchema = z.object({ id: z.string().regex(uuidRegex) });

// ─────────────────────────────────────────────────────────────────────────────
// Tipos de entrada/salida (espejo de los contratos que la UI ya consumía)
// ─────────────────────────────────────────────────────────────────────────────

export type CreateMasterPartyInput = z.infer<typeof createMasterPartySchema>;
export type UpdateMasterPartyInput = z.infer<typeof updateMasterPartySchema>;
export type DeleteMasterPartyInput = z.infer<typeof deleteMasterPartySchema>;
export type ActivateMasterPartyInput = z.infer<typeof activateMasterPartySchema>;
export type ConsolidateLocalPartyInput = z.infer<typeof consolidateLocalPartySchema>;
export type ConnectPartyCatalogInput = z.infer<typeof connectPartyCatalogSchema>;
export type DisconnectPartyCatalogInput = z.infer<typeof disconnectPartyCatalogSchema>;
export type IncorporateStorePartiesInput = z.infer<typeof incorporateStorePartiesSchema>;
export type CreateSupplierLocalInput = z.infer<typeof createSupplierLocalSchema>;

export interface CreateMasterPartyResult {
  status: string;
  master_party_id?: string;
  customer_id?: string | null;
  supplier_id?: string | null;
  source?: string;
  name_duplicates?: Array<{ id: string; code: string; name: string }>;
}

export interface UpdateMasterPartyResult {
  status: string;
  applied: string[];
  changed?: boolean;
}

export interface DeleteMasterPartyResult {
  status: string;
  master_party_id?: string;
  deleted?: boolean;
}

export interface ActivateMasterPartyResult {
  status: string;
  customer_id?: string | null;
  supplier_id?: string | null;
}

export interface ConsolidateLocalPartyResult {
  status: string;
  master_party_id?: string;
  kind?: string;
  local_id?: string;
  mode?: string;
  name_duplicates_in_master?: Array<{ id: string; code: string; name: string }>;
}

export interface CreateSupplierLocalResult {
  status: string;
  supplier?: {
    id: string;
    name: string;
    [k: string]: unknown;
  };
}
