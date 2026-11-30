/**
 * CP-FIN-SUBMAYOR-001 — Tipos del Submayor Contable por Movimientos.
 *
 * Espejo EXACTO de los JSON devueltos por los RPC del motor de partida doble
 * (fin_get_subledger / fin_get_entry_detail / fin_get_entries_for_document),
 * expuestos por GET /api/fin/statements/subledger, /entry-detail y
 * /entries-by-document. Los endpoints devuelven el JSON del RPC directamente
 * (sin wrapper), igual que el resto de /api/fin.
 *
 * Convenciones del motor (documentadas en la migración 20261130120000):
 *  · Los importes Debe/Haber están en CUP (moneda contable, amount_cup).
 *  · El saldo acumulado es naturaleza-aware por CUENTA: activo/gasto →
 *    débito−crédito; pasivo/patrimonio/ingreso → crédito−débito.
 *  · Las monedas originales NUNCA se suman entre sí (FIN-009): el desglose
 *    por moneda agrupa importes nominales homogéneos.
 */

// ── Submayor (fin_get_subledger) ────────────────────────────────────────────

/** Una LÍNEA de asiento (partida) del submayor — nunca se colapsa. */
export interface SubledgerRow {
  id: string;
  entry_id: string;
  /** Fecha efectiva (económica) del movimiento contable. */
  economic_date: string;
  posted_at: string;
  document_type: string;
  /** ID real del documento de origen; NULL en asientos sin documento. */
  document_id: string | null;
  document_number: string | null;
  /** Evento del asiento: reconocimiento|pago|anulacion|apertura|ajuste_manual. */
  event: string;
  /** Estado del asiento: posted|reversed. */
  status: 'posted' | 'reversed';
  description: string | null;
  category_code: string;
  category_name: string;
  category_clase: 'activo' | 'pasivo' | 'patrimonio' | 'ingreso' | 'gasto' | string;
  category_grupo: string;
  sense: 'debito' | 'credito';
  /** Nominal de la línea (CUP contable). */
  amount: number;
  amount_cup: number;
  currency: string;
  currency_origin: string | null;
  amount_origin: number | null;
  exchange_rate: number | null;
  /** Importe al Debe (CUP contable) — NULL cuando la partida es del Haber. */
  debe: number | null;
  /** Importe al Haber (CUP contable) — NULL cuando la partida es del Debe. */
  haber: number | null;
  /** Otras categorías del mismo asiento (contrapartidas reales del motor). */
  contrapartidas: string | null;
  /** Saldo acumulado de la cuenta de la fila al momento del movimiento. */
  saldo_acumulado: number;
}

export interface SubledgerIndicators {
  movimientos: number;
  asientos: number;
  debe: number;
  haber: number;
  diferencia: number;
  asientos_equilibrados: number;
  asientos_desequilibrados: number;
  /** Documentos con errores de contabilización pendientes (reprocesables). */
  con_incidencias: number;
}

export interface SubledgerPorTipo {
  tipo: string;
  nombre: string | null;
  asientos: number;
  lineas: number;
  debe: number;
  haber: number;
}

/** Desglose por moneda ORIGINAL (FIN-009: grupos homogéneos, sin mezclas). */
export interface SubledgerPorMoneda {
  moneda: string;
  movimientos: number;
  /** Nominal de la moneda del grupo. */
  importe: number;
  /** Referencia contable en CUP (con la tasa documental de cada línea). */
  importe_cup: number;
}

export interface SubledgerTipoCatalog {
  code: string;
  name: string;
}

export interface SubledgerCategoriaCatalog {
  code: string;
  name: string;
  clase: string;
  grupo: string;
}

export interface SubledgerData {
  desde: string;
  hasta: string;
  generacion: { id: string | null; code: string | null } | null;
  /** Total de LÍNEAS que cumplen el filtro (para paginar). */
  total: number;
  total_asientos: number;
  indicadores: SubledgerIndicators;
  por_tipo: SubledgerPorTipo[];
  monedas: SubledgerPorMoneda[];
  /** Solo con filtro de cuenta única (submayor de una clasificación). */
  saldo_inicial: number | null;
  saldo_final: number | null;
  clase_categoria: string | null;
  /** Catálogos de filtros — SOLO en la primera página (offset 0). */
  tipos_disponibles: SubledgerTipoCatalog[] | null;
  categorias_disponibles: SubledgerCategoriaCatalog[] | null;
  filas: SubledgerRow[];
}

// ── Detalle de asiento (fin_get_entry_detail) ──────────────────────────────

export interface EntryDetailPartida {
  id: string;
  category_code: string;
  category_name: string | null;
  clase: string | null;
  grupo: string | null;
  sense: 'debito' | 'credito';
  amount: number;
  amount_cup: number;
  currency: string;
  currency_origin: string | null;
  amount_origin: number | null;
  exchange_rate: number | null;
  description: string | null;
  traza: Record<string, unknown> | null;
}

export interface EntryDetailAsiento {
  id: string;
  store_id: string;
  store_name: string;
  document_type: string;
  document_type_name: string | null;
  document_id: string | null;
  document_number: string | null;
  event: string;
  economic_date: string;
  posted_at: string;
  status: 'posted' | 'reversed';
  description: string | null;
  reversal_of: string | null;
  payment_ref: string | null;
  created_by: string | null;
  generacion: { id: string | null; code: string | null } | null;
  regla: {
    id: string;
    version: number;
    status: string;
    effective_from: string;
    notes: string | null;
    ambito_tienda: boolean;
  } | null;
  movements_snapshot: unknown;
}

export interface EntryDetailComprobacion {
  total_debe: number;
  total_haber: number;
  diferencia: number;
  equilibrado: boolean;
}

export interface EntryDetailRelacionado {
  entry_id: string;
  event: string;
  economic_date: string;
  posted_at: string;
  status: 'posted' | 'reversed';
  document_number: string | null;
  total_debe: number;
  total_haber: number;
  relacion: 'mismo_documento' | 'reversa_de' | 'reversado_por';
}

export interface EntryDetailData {
  asiento: EntryDetailAsiento;
  partidas: EntryDetailPartida[];
  comprobacion: EntryDetailComprobacion;
  relacionados: EntryDetailRelacionado[];
}

// ── Asientos por documento (fin_get_entries_for_document) ──────────────────

export interface DocumentEntrySummary {
  entry_id: string;
  event: string;
  economic_date: string;
  posted_at: string;
  status: 'posted' | 'reversed';
  document_number: string | null;
  reversal_of: string | null;
  total_debe: number;
  total_haber: number;
}

// ── Filtros de la vista (conservados en el store durante la navegación) ────

export type SubledgerEstadoFiltro = '' | 'posted' | 'reversed';

export interface SubledgerFilters {
  /** Tienda consultada (membresía del usuario; default: tienda activa). */
  storeId: string;
  from: string;
  to: string;
  /** Tipos documentales seleccionados ([] = todos). */
  tipos: string[];
  /** '' = todos. */
  evento: string;
  estado: SubledgerEstadoFiltro;
  /** Código de categoría ('' = todas). */
  categoria: string;
  /** '' = todas. */
  moneda: string;
  /** Búsqueda por número de documento o ID (parcial). */
  docRef: string;
  /** Búsqueda por concepto/descripción/referencia (parcial). */
  busqueda: string;
}

/** Etiquetas de eventos del asiento (misma taxonomía del motor). */
export const SUBLEDGER_EVENT_LABELS: Record<string, string> = {
  reconocimiento: 'Reconocimiento',
  pago: 'Pago',
  anulacion: 'Anulación',
  apertura: 'Apertura',
  ajuste_manual: 'Ajuste manual',
};

export function subledgerEventLabel(event: string): string {
  return SUBLEDGER_EVENT_LABELS[event] ?? (event ? event.charAt(0).toUpperCase() + event.slice(1) : '—');
}

/** Etiqueta de estado contable del asiento (derivada, presentación pura). */
export function subledgerStatusEntryLabel(row: { status: string; event: string }): string {
  if (row.status === 'reversed') return 'Reversado';
  if (row.event === 'anulacion') return 'Anulación (compensatorio)';
  return 'Contabilizado';
}
