/**
 * PILOT-010 (ADNEGOCIO-ARCH-INVENTORY-PILOT-010) — Cliente de la puerta
 * /api/inventory/receptions/import-resolve.
 * ============================================================================
 * Sustituye las llamadas DIRECTAS del navegador a la RPC
 * `resolve_reception_import_rows` (useReceptionState ×3 + ReceptionExpressMode
 * ×1). La RPC (escritor canónico: alta/activación de filas locales vinculadas
 * al Catálogo Maestro) corre ahora server-side con el JWT de la sesión; la
 * puerta valida el contrato (Zod .strict()), la membresía de tienda y aplica
 * rate limit. La RPC re-valida autorización internamente y audita con el
 * actor real.
 *
 * La respuesta (results/summary/catalog_connected) es EXACTA la de la RPC
 * histórica — los consumidores mapean índices/estados sin cambios.
 */
import { authHeaders } from '@/services/store-api-client';

export interface ImportResolveRow {
  sku?: string | null;
  name: string;
  barcode?: string | null;
  quantity: number;
  unit_cost?: number;
  unit_of_measure?: string | null;
  sale_price?: number | null;
  price_currency?: string | null;
}

export interface ImportResolveResultRow {
  index?: number;
  action?: string;
  status?: string;
  sku?: string | null;
  product_id?: string | null;
  reasons?: string[];
  [key: string]: unknown;
}

export interface ImportResolveResponse {
  results?: ImportResolveResultRow[];
  summary?: Record<string, unknown>;
  catalog_connected?: boolean;
  [key: string]: unknown;
}

/**
 * Resuelve filas del importador por la puerta del dominio.
 * Lanza Error con el mensaje del servidor (códigos ERR_* preservados — la
 * UI los presenta igual que con la llamada RPC directa histórica).
 */
export async function resolveImportRowsViaGateway(params: {
  storeId: string;
  rows: ImportResolveRow[];
  confirmReactivation?: string[];
}): Promise<ImportResolveResponse> {
  const res = await fetch('/api/inventory/receptions/import-resolve', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      storeId: params.storeId,
      rows: params.rows,
      ...(params.confirmReactivation && params.confirmReactivation.length > 0
        ? { confirmReactivation: params.confirmReactivation }
        : {}),
    }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as
      | { error?: unknown; message?: unknown; code?: unknown }
      | null;
    const msg =
      (body && typeof body.message === 'string' && body.message) ||
      (body && typeof body.error === 'string' && body.error) ||
      `Error del servidor (HTTP ${res.status})`;
    const codePart = body && typeof body.code === 'string' && body.code ? ` (${body.code})` : '';
    throw new Error(`${msg}${codePart}`);
  }
  return (await res.json()) as ImportResolveResponse;
}
