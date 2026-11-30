/**
 * CP-FIN-SUBMAYOR-001 — capa de fetch del Submayor Contable.
 *
 * Patrón canónico del repo (fin-api.ts): Authorization Bearer con el token
 * de useAuthStore (el backend withAuth SOLO autentica por Bearer, SEC-024
 * fail-closed). Los endpoints devuelven el JSON del RPC directamente; los
 * errores llegan como { error: string } → se convierten en excepción.
 */
import type {
  DocumentEntrySummary,
  EntryDetailData,
  SubledgerData,
  SubledgerFilters,
} from './types';

/** Encabezados con sesión (idénticos al patrón finAuthHeaders del repo). */
function subledgerAuthHeaders(token: string | null): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/** GET + manejo uniforme de { error } del backend. */
async function subledgerFetch<T>(url: string, token: string | null): Promise<T> {
  const res = await fetch(url, { headers: subledgerAuthHeaders(token) });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string'
        ? (body as { error: string }).error
        : null) ?? `Error ${res.status} al consultar el submayor contable`;
    throw new Error(message);
  }
  return body as T;
}

/** Consulta el submayor con los filtros aplicados (página offset/limit). */
export function fetchSubledger(
  filters: SubledgerFilters,
  limit: number,
  offset: number,
  token: string | null,
): Promise<SubledgerData> {
  const params = new URLSearchParams({
    store_id: filters.storeId,
    from: filters.from,
    to: filters.to,
    limit: String(limit),
    offset: String(offset),
  });
  if (filters.tipos.length > 0) params.set('types', filters.tipos.join(','));
  if (filters.evento) params.set('event', filters.evento);
  if (filters.estado) params.set('status', filters.estado);
  if (filters.categoria) params.set('category', filters.categoria);
  if (filters.moneda) params.set('currency', filters.moneda);
  if (filters.docRef.trim()) params.set('doc_ref', filters.docRef.trim());
  if (filters.busqueda.trim()) params.set('search', filters.busqueda.trim());
  return subledgerFetch<SubledgerData>(`/api/fin/statements/subledger?${params.toString()}`, token);
}

/** Detalle completo de un asiento (FASE 3). */
export function fetchEntryDetail(entryId: string, token: string | null): Promise<EntryDetailData> {
  const params = new URLSearchParams({ entry_id: entryId });
  return subledgerFetch<EntryDetailData>(`/api/fin/statements/entry-detail?${params.toString()}`, token);
}

/** Asientos generados por un documento operativo (FASE 5). */
export function fetchEntriesForDocument(
  storeId: string,
  documentType: string,
  documentId: string,
  token: string | null,
): Promise<DocumentEntrySummary[]> {
  const params = new URLSearchParams({
    store_id: storeId,
    document_type: documentType,
    document_id: documentId,
  });
  return subledgerFetch<DocumentEntrySummary[]>(
    `/api/fin/statements/entries-by-document?${params.toString()}`,
    token,
  );
}
