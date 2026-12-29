/**
 * PUERTA DE DATOS POR DOMINIO — Fichas de costo de producto (ADNEGOCIO-ARCH-GW-F8, lote 3)
 * ============================================================================
 * Contratos de entrada/salida de la puerta del dominio `product_cost_sheets`
 * (familia `/api/product-cost-sheets`): lectura por tienda, resolución de FC de
 * un producto, guardado (POST), desconexión/borrado lógico (PATCH) e
 * invalidación de la tienda (`/invalidate`).
 *
 * F8 (H-06): estas rutas creaban un cliente service_role artesanal
 * (`createClient` + `SUPABASE_SERVICE_ROLE_KEY`) en el propio handler y
 * escribían directo en `product_cost_sheets` / `products`, o usaban la fábrica
 * admin (`invalidate`). La lógica vive ahora en `service.ts` con cliente de
 * SESIÓN + RLS y autorización explícita; las rutas son adaptadores delgados
 * (mismo patrón contracts/http/service que store-config (F6a), finanzas (F7) y
 * comisiones (F8 lotes 1-2)).
 *
 * Modelo de autorización (espejo EXACTO de las políticas RLS vigentes de
 * `product_cost_sheets`, verificadas en el catálogo de CostproE2E):
 *   SELECT        → is_global_admin() OR membership activa de la tienda
 *   INSERT/UPDATE → is_global_admin() OR membership activa con rol
 *                   admin | manager | encargado | costo
 *   DELETE        → is_global_admin() (no se usa: el borrado es lógico)
 * `invalidate` usa el mismo predicado INSERT/UPDATE.
 *
 * Decisiones de diseño:
 *  - CERO cambios en las reglas de negocio de costeo: los esquemas Zod, los
 *    cuerpos de error (vocabulario de api-errors), los códigos HTTP y el orden
 *    de validación son los históricos de las rutas, trasladados VERBATIM.
 *  - El contexto de tienda lo determina el SERVIDOR: ningún `store_id` del
 *    navegador se usa sin verificarlo antes contra la sesión (403 fail-closed).
 *  - NUEVO (cierre de brecha F8): POST verificaba la tienda del body pero NO
 *    que el producto perteneciera a esa tienda; con service_role un usuario
 *    con rol en la tienda A podía enlazar una FC a un producto de la tienda B
 *    (y sobrescribir `products.cost_sheet_id` de B). Ahora el producto se
 *    resuelve con el cliente de sesión (RLS) y debe pertenecer a `store_id`;
 *    si no, 404 PRODUCT_NOT_FOUND sin revelar datos.
 *  - Divergencia documentada: un producto o una FC de OTRA tienda ya no
 *    responde 403 (se leía con service_role y luego se denegaba) sino 404,
 *    porque con el cliente de sesión RLS lo oculta. Menos información
 *    filtrada; el 403 se conserva siempre que el recurso es visible.
 *  - EXCEPCIÓN PRIVILEGIADA JUSTIFICADA (única de la puerta): el enlace de
 *    clave foránea `products.cost_sheet_id` (enlazar al guardar, desenlazar al
 *    borrar lógicamente) se ejecuta con el cliente admin SOLO después de que
 *    el cliente de sesión haya acreditado que la FC y el producto pertenecen
 *    a una tienda donde el llamador tiene rol de escritura. Motivo: la única
 *    política UPDATE de `products` (`products_tenant_update`) exige
 *    `tenant_id = current_user_tenant_id()` y `products.tenant_id` carece de
 *    default/trigger, por lo que los productos con `tenant_id NULL` (filas
 *    heredadas/importadas; 12 de 41 en CostproE2E) NO son actualizables con el
 *    cliente de sesión — ni siquiera por un admin global — y el enlace
 *    fallaría en silencio. La escritura se limita a la columna `cost_sheet_id`
 *    de filas ya validadas por sesión. Ver OPEN-ITEMS (OI-034) para su
 *    retirada futura (requiere decisión sobre datos/RLS).
 *  - Segunda escritura privilegiada, misma lógica de acotación (hallazgo Codex
 *    #1919): una FC activa del producto registrada bajo OTRA tienda (dato
 *    huérfano que el viejo POST cross-tienda podía crear) queda oculta por RLS
 *    y haría fallar el insert con el índice único parcial. La puerta la retira
 *    lógicamente (`deleted_at`) con el cliente admin antes de insertar la FC en
 *    la tienda real del producto — únicamente cuando la sesión ya acreditó rol
 *    de escritura en esa tienda y que el producto pertenece a ella.
 *  - El RPC `save_product_cost_sheet` (SECURITY DEFINER) NO se usa: aunque
 *    autoriza igual, en la rama UPDATE reescribe `cost_price_updated_at`
 *    (consumido por fc-automation / useProductFCStatus) y no comprueba la
 *    tienda del producto → cambiaría el comportamiento vigente.
 */
import { z } from 'zod';
import { uuidLoose, getProductCostSheetSchema, saveProductCostSheetSchema } from '@/validation/api-schemas';

// ─────────────────────────────────────────────────────────────────────────────
// Errores del dominio
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Error de la puerta: `body` es el cuerpo EXACTO (vocabulario `api-errors`)
 * que la ruta devolvía antes de F8 — paridad de contrato.
 */
export class ProductCostSheetsError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: Record<string, unknown>,
  ) {
    super(typeof body.error === 'string' ? body.error : 'ProductCostSheetsError');
    this.name = 'ProductCostSheetsError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Autorización (espejo de RLS — no divergir)
// ─────────────────────────────────────────────────────────────────────────────

/** Roles de membresía que RLS admite para INSERT/UPDATE con membership activa. */
export const SHEET_WRITE_ROLES = ['admin', 'manager', 'encargado', 'costo'] as const;

export interface SessionMembership {
  store_id?: string | null;
  role?: string | null;
  status?: string | null;
}

export interface SessionUserLike {
  id: string;
  role: string;
  memberships?: SessionMembership[];
}

/** Espejo de `is_global_admin()`: rol global admin | superadmin. */
export function isGlobalAdmin(user: SessionUserLike): boolean {
  return user.role === 'admin' || user.role === 'superadmin';
}

/** Espejo de la política SELECT: admin global OR membership activa de la tienda. */
export function canReadStore(user: SessionUserLike, storeId: string): boolean {
  return isGlobalAdmin(user) || Boolean(user.memberships?.some(
    (m) => m.store_id === storeId && m.status === 'active',
  ));
}

/**
 * Espejo de las políticas INSERT/UPDATE: admin global OR membership activa
 * con rol admin | manager | encargado | costo.
 */
export function canWriteStore(user: SessionUserLike, storeId: string): boolean {
  return isGlobalAdmin(user) || Boolean(user.memberships?.some(
    (m) => m.store_id === storeId && m.status === 'active'
      && SHEET_WRITE_ROLES.some((r) => r === m.role),
  ));
}

// ─────────────────────────────────────────────────────────────────────────────
// Esquemas (históricos, trasladados VERBATIM)
// ─────────────────────────────────────────────────────────────────────────────

/** GET /api/product-cost-sheets (modo listado por tienda): ?store_id=… */
export const listByStoreSchema = z.object({ store_id: uuidLoose });

/** GET /api/product-cost-sheets (modo producto): ?product_id=…&store_id=… */
export const getProductSheetQuerySchema = getProductCostSheetSchema;

/** POST /api/product-cost-sheets — cuerpo de guardado (histórico). */
export const saveSheetBodySchema = saveProductCostSheetSchema;
export type SaveSheetInput = z.infer<typeof saveSheetBodySchema>;

/** PATCH /api/product-cost-sheets — borrado lógico (histórico). */
export const softDeleteBodySchema = z.object({ cost_sheet_id: uuidLoose });

/** POST /api/product-cost-sheets/invalidate (histórico). */
export const invalidateBodySchema = z.object({ storeId: uuidLoose });

// ─────────────────────────────────────────────────────────────────────────────
// Tipos de salida
// ─────────────────────────────────────────────────────────────────────────────

export type SheetContract = Record<string, unknown>;

export interface SavedSheet {
  id: string;
  product_id: string;
  cost_price: number | string;
  cost_price_updated_at?: string | null;
  sync_status: string;
}

export interface InvalidateResult {
  success: true;
  affected: number;
  storeId: string;
}
