/**
 * report-model.ts — Modelo puro compartido de los reportes de Servicios
 * Recibidos (misión 2026-12-04: mejora de Servicios Recibidos + Análisis de
 * Servicios vs. Ventas).
 *
 * FUENTE DE VERDAD (documentada en el PR):
 *  · received_services.total_amount + currency + exchange_rate → equivalente
 *    CUP canónico con la MISMA fórmula del motor de pagos oficial
 *    (migración ADN-008, register_supplier_payment):
 *      CUP → amount ; otra moneda → amount × COALESCE(exchange_rate, 1).
 *  · received_services.service_date (DATE) es la FECHA DE NEGOCIO del
 *    servicio (MISIÓN POLÍTICA TEMPORAL 2026-10-18: fecha seleccionable;
 *    created_at es metadata, nunca criterio de atribución).
 *  · Estados con validez financiera: solo 'active'. Los borradores no
 *    contabilizan y voided/cancelled son nulidad compuesta (el guard oficial
 *    de pagos usa status NOT IN ('voided','cancelled')).
 *  · Tipos: catálogo GLOBAL service_types (store_id NULL). En el sistema NO
 *    existe clasificación de grupos de tipos → no se inventan grupos.
 *  · Documentos vinculados: service_reception_links (→ receipts) y
 *    service_production_order_links (→ production_orders), con
 *    allocated_amount por vínculo (reparto del importe del servicio).
 *  · Ventas: transactions status='completed' (una reversión pasa el status a
 *    'reversed' — migración V2.2 — y voided/failed/cancelled/compensated
 *    quedan fuera por el mismo filtro), atribuidas al día de negocio de
 *    completed_at en BUSINESS_TIMEZONE vía businessDayOf/businessDayWindow
 *    (lib/cash-report/period-attribution.ts, criterio canónico del sistema).
 *    Importe CUP por venta: payment_transactions.amount_cup (conversión
 *    histórica autoritativa, patrón /api/sales/summary PR-4.4I); fallback
 *    legacy sin payment_transactions: cash_amount + transfer_amount (CUP)
 *    y zelle_amount × sale_exchange_rate (zelle es USD). Ventas USD sin tasa
 *    válida NO se convierten: se separan en warnings para no presentar
 *    porcentajes engañosos (misión §3.2).
 *
 * Este módulo es puro (sin I/O) para poder testear el 100% de las reglas.
 */

import { BUSINESS_TIMEZONE } from '@/lib/cash-report/period-attribution';
import { havanaBusinessDayAt } from '@/lib/time/havana-rules';

// ─────────────────────────────────────────────────────────────────────
// Conversión canónica a CUP (misma fórmula del motor de pagos)
// ─────────────────────────────────────────────────────────────────────

/** Equivalente CUP canónico de un importe en su moneda (fórmula motor de pagos). */
export function amountCupEquivalent(amount: number, currency: string | null | undefined, exchangeRate: number | null | undefined): number {
  const a = Number(amount) || 0;
  if (String(currency || 'CUP').toUpperCase() === 'CUP') return a;
  const rate = Number(exchangeRate);
  if (!Number.isFinite(rate) || rate <= 0) return 0; // sin conversión válida — el llamador debe contabilizar el caso
  return round2(a * rate);
}

export function round2(v: number): number {
  return Math.round((Number(v) || 0) * 100) / 100;
}

/**
 * Día de negocio de un instante ISO con protección: instante inválido → null
 * (el llamador lo descarta con auditoría, nunca lo atribuye al día erróneo).
 * PILOT-005: America/Havana se resuelve con la autoridad versionada (IANA 2026f),
 * no con el ICU del runtime.
 */
export function businessDayOfSafe(input: string, tz: string = BUSINESS_TIMEZONE): string | null {
  try {
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return null;
    if (tz === BUSINESS_TIMEZONE) return havanaBusinessDayAt(d.getTime()); // YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d); // YYYY-MM-DD
  } catch {
    return null;
  }
}

export interface LegacySaleInput {
  saleCurrency: string | null | undefined;
  saleExchangeRate: number | null | undefined;
  cashAmount: number | null | undefined;
  transferAmount: number | null | undefined;
  zelleAmount: number | null | undefined;
  totalAmount: number | null | undefined;
}

/**
 * Equivalente CUP de una venta LEGACY sin payment_transactions
 * (patrón /api/sales/summary PR-4.4I, extendido a la consolidación CUP):
 *  · venta USD (sale_currency='USD'): total × sale_exchange_rate — sin tasa
 *    válida → null (sin conversión inventada).
 *  · venta CUP/legacy: cash + transfer (CUP) + zelle × tasa (zelle es USD;
 *    si hay zelle sin tasa → null, no se mezcla).
 */
export function legacySaleCupEquivalent(s: LegacySaleInput): number | null {
  const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) || 0 : 0);
  const rate = Number(s.saleExchangeRate);
  const cur = String(s.saleCurrency || 'CUP').toUpperCase();
  if (cur === 'USD') {
    if (!Number.isFinite(rate) || rate <= 0) return null;
    return round2(num(s.totalAmount) * rate);
  }
  const zelle = num(s.zelleAmount);
  if (zelle > 0) {
    if (!Number.isFinite(rate) || rate <= 0) return null;
    return round2(num(s.cashAmount) + num(s.transferAmount) + zelle * rate);
  }
  return round2(num(s.cashAmount) + num(s.transferAmount));
}

/** ¿Conversión válida a CUP? (CUP nativo o tasa > 0 finita). */
export function hasValidCupConversion(currency: string | null | undefined, exchangeRate: number | null | undefined): boolean {
  if (String(currency || 'CUP').toUpperCase() === 'CUP') return true;
  const rate = Number(exchangeRate);
  return Number.isFinite(rate) && rate > 0;
}

// ─────────────────────────────────────────────────────────────────────
// Período (mes actual por defecto, zona horaria de negocio)
// ─────────────────────────────────────────────────────────────────────

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function todayBusinessDay(now: Date = new Date()): string {
  // PILOT-005: autoridad versionada (IANA 2026f) — no ICU del runtime.
  return havanaBusinessDayAt(now.getTime()); // YYYY-MM-DD
}

/** Rango [primer día, último día] del mes de `day` (YYYY-MM-DD). */
export function monthRangeOfDay(day: string): { from: string; to: string } {
  if (!DATE_ONLY.test(day)) throw new Error(`monthRangeOfDay: se espera YYYY-MM-DD, recibido ${day}`);
  const [y, m] = day.split('-').map(Number);
  const from = `${day.slice(0, 7)}-01`;
  // Último día del mes: día 0 del mes siguiente.
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { from, to };
}

/** Rango del mes actual (zona horaria de negocio). */
export function currentMonthRange(now: Date = new Date()): { from: string; to: string } {
  return monthRangeOfDay(todayBusinessDay(now));
}

export function isDateOnly(v: unknown): v is string {
  return typeof v === 'string' && DATE_ONLY.test(v);
}

/** ¿`day` (YYYY-MM-DD) dentro del rango inclusivo [from, to]? */
export function isWithinRange(day: string, from: string, to: string): boolean {
  return day >= from && day <= to;
}

// ─────────────────────────────────────────────────────────────────────
// Paginación
// ─────────────────────────────────────────────────────────────────────

export const ALLOWED_PAGE_SIZES = [25, 50, 100] as const;

export function normalizePageSize(raw: number | string | null | undefined, fallback = 25): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const allowed = ALLOWED_PAGE_SIZES as readonly number[];
  return allowed.includes(n) ? n : fallback;
}

export function normalizePage(raw: number | string | null | undefined, fallback = 1): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.floor(n);
}

export function pageBounds(page: number, pageSize: number): { from: number; to: number } {
  // PostgREST .range(from, to) es INCLUSIVO en ambos extremos.
  const from = (page - 1) * pageSize;
  return { from, to: from + pageSize - 1 };
}

export function totalPages(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil((Number(total) || 0) / pageSize));
}

// ─────────────────────────────────────────────────────────────────────
// Totales por moneda (nunca se suman monedas distintas)
// ─────────────────────────────────────────────────────────────────────

export interface CurrencyTotals {
  [currency: string]: { total: number; count: number };
}

/** Suma importes por moneda SIN mezclar (cada moneda su línea). */
export function totalsByCurrency(rows: Array<{ amount: number; currency: string | null | undefined }>): CurrencyTotals {
  const out: CurrencyTotals = {};
  for (const r of rows) {
    const cur = String(r.currency || 'CUP').toUpperCase();
    if (!out[cur]) out[cur] = { total: 0, count: 0 };
    out[cur].total = round2(out[cur].total + (Number(r.amount) || 0));
    out[cur].count += 1;
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────
// Agrupación por documento (PDF Servicios Recibidos)
// ─────────────────────────────────────────────────────────────────────

/** Vínculo documento de un servicio (ya resuelto por el API). */
export interface ServiceDocLink {
  /** 'receipt' = Recepción (ENT-…) · 'production_order' = Orden de Producción/Servicio. */
  kind: 'receipt' | 'production_order';
  documentId: string;
  /** Número documental (ENT-NNNNNN-AAAA u OP-…); null → usa reference_doc del vínculo. */
  documentNumber: string | null;
  referenceDoc: string | null;
  /** Importe asignado del servicio a este documento (reparto oficial). */
  allocatedAmount: number;
}

export interface ServiceRowForGrouping {
  id: string;
  service_number: string;
  service_date: string;
  service_type_name: string;
  supplier: string | null;
  reference_doc: string | null;
  total_amount: number;
  currency: string;
  status: string;
  links?: ServiceDocLink[];
}

export interface DocGroup {
  /** Clave del grupo: 'no-doc' para la sección «Sin documento asociado». */
  key: string;
  label: string;
  kind: 'receipt' | 'production_order' | 'no-doc';
  /** Servicios con al menos un vínculo a este documento. */
  services: ServiceRowForGrouping[];
  /** Subtotal por moneda de la ASIGNACIÓN de esos servicios a este documento. */
  subtotalByCurrency: CurrencyTotals;
}

export interface GroupingResult {
  groups: DocGroup[];
  /** Total general por moneda = Σ asignaciones por documento + Σ servicios sin vínculo. */
  grandTotalByCurrency: CurrencyTotals;
  /** Nº de servicios incluidos (cada servicio cuenta UNA vez). */
  serviceCount: number;
  /** Nº de documentos distintos con servicios (excluye la sección sin documento). */
  documentCount: number;
  /**
   * Residuo no asignado por moneda: Σ total_amount de servicios VINCULADOS
   * menos Σ assigned de sus vínculos. Si el reparto oficial está completo vale
   * ~0; distinto de 0 se EXPLICA en el PDF (nunca se oculta ni se doble-cuenta).
   */
  unallocatedByCurrency: CurrencyTotals;
}

/**
 * Agrupa servicios por documento para el PDF:
 *  · Un servicio con N vínculos aparece en cada documento con SU parte
 *    asignada (allocated_amount) — las partes son complementarias, así que
 *    el total del servicio NO se duplica: se reparte.
 *  · Servicios sin ningún vínculo → grupo «Sin documento asociado» con su
 *    total completo (nunca desaparecen).
 *  · Total general = Σ subtotales de documentos + Σ servicios sin documento
 *    (+ residuo de asignación, visible y explicado).
 */
export function groupServicesByDocument(rows: ServiceRowForGrouping[]): GroupingResult {
  const groups: DocGroup[] = [];
  const byKey = new Map<string, DocGroup>();
  let serviceCount = 0;
  const unallocated: CurrencyTotals = {};

  const ensureGroup = (key: string, label: string, kind: DocGroup['kind']): DocGroup => {
    let g = byKey.get(key);
    if (!g) {
      g = { key, label, kind, services: [], subtotalByCurrency: {} };
      byKey.set(key, g);
      groups.push(g);
    }
    return g;
  };

  for (const svc of rows) {
    serviceCount += 1;
    const cur = String(svc.currency || 'CUP').toUpperCase();
    const validLinks = (svc.links || []).filter(l => l.kind === 'receipt' || l.kind === 'production_order');

    if (validLinks.length === 0) {
      const g = ensureGroup('no-doc', 'Sin documento asociado', 'no-doc');
      g.services.push(svc);
      const t = g.subtotalByCurrency[cur] || { total: 0, count: 0 };
      t.total = round2(t.total + (Number(svc.total_amount) || 0));
      t.count += 1;
      g.subtotalByCurrency[cur] = t;
      continue;
    }

    // Suma de partes asignadas del servicio (una por documento).
    let allocatedSum = 0;
    for (const link of validLinks) {
      const docLabel = link.documentNumber || link.referenceDoc || link.documentId.slice(0, 8);
      const key = `${link.kind}:${link.documentId}`;
      const g = ensureGroup(key, docLabel, link.kind);
      if (!g.services.some(s => s.id === svc.id)) g.services.push(svc);
      const alloc = Number(link.allocatedAmount) || 0;
      allocatedSum += alloc;
      const t = g.subtotalByCurrency[cur] || { total: 0, count: 0 };
      t.total = round2(t.total + alloc);
      t.count += 1;
      g.subtotalByCurrency[cur] = t;
    }
    // Residuo del reparto (visible, jamás inventado): total − Σ asignado.
    const residual = round2((Number(svc.total_amount) || 0) - allocatedSum);
    if (Math.abs(residual) >= 0.005) {
      const t = unallocated[cur] || { total: 0, count: 0 };
      t.total = round2(t.total + residual);
      t.count += 1;
      unallocated[cur] = t;
    }
  }

  // Orden: documentos primero (recepciones, luego órdenes), sin-doc al final.
  const order: Record<DocGroup['kind'], number> = { receipt: 0, production_order: 1, 'no-doc': 2 };
  groups.sort((a, b) => order[a.kind] - order[b.kind] || a.label.localeCompare(b.label));

  // Total general por moneda.
  const grand: CurrencyTotals = {};
  for (const g of groups) {
    for (const [cur, t] of Object.entries(g.subtotalByCurrency)) {
      const acc = grand[cur] || { total: 0, count: 0 };
      acc.total = round2(acc.total + t.total);
      acc.count += t.count;
      grand[cur] = acc;
    }
  }

  return {
    groups,
    grandTotalByCurrency: grand,
    serviceCount,
    documentCount: groups.filter(g => g.kind !== 'no-doc').length,
    unallocatedByCurrency: unallocated,
  };
}

// ─────────────────────────────────────────────────────────────────────
// Análisis Servicios vs. Ventas (agregación diaria pura)
// ─────────────────────────────────────────────────────────────────────

export interface DayAnalysisRow {
  /** YYYY-MM-DD (fecha de negocio). */
  date: string;
  /** Σ servicios del día, por moneda (importes nativos, sin mezclar). */
  servicesByCurrency: CurrencyTotals;
  /** Σ servicios del día en equivalente CUP canónico. */
  servicesCup: number;
  /** Σ ventas del día en equivalente CUP. */
  salesCup: number;
  /** Ventas del día sin conversión CUP válida (se reportan aparte, no en el %). */
  salesWithoutValidConversionCup: boolean;
}

export interface PeriodAnalysisTotals {
  servicesCup: number;
  salesCup: number;
  /** % global = Σ servicios del período / Σ ventas del período (NO promedio diario). */
  percent: number | null;
}

export interface PeriodAnalysisResult {
  days: DayAnalysisRow[];
  totals: PeriodAnalysisTotals;
  /** Ventas legacy sin conversión válida (conteo) para el aviso del reporte. */
  salesWithoutRateCount: number;
}

/** Fila de venta ya atribuida a su día de negocio con su equivalente CUP. */
export interface SaleAttribution {
  day: string;
  amountCup: number | null; // null = sin conversión válida
}

/**
 * Agrega por día calendario (fecha de negocio) servicios y ventas:
 *  · Servicios: importes por moneda + equivalente CUP canónico.
 *  · Ventas: equivalente CUP por venta (cada venta cuenta UNA vez).
 *  · Días sin ventas → ventasCup = 0 → porcentaje «—» (sin división por cero).
 *  · % global = Σ servicios / Σ ventas del período (nunca promedio de %).
 */
export function analyzeDaily(
  from: string,
  to: string,
  services: Array<{ service_date: string; total_amount: number; currency: string | null | undefined; exchange_rate: number | null | undefined }>,
  sales: SaleAttribution[],
): PeriodAnalysisResult {
  if (!isDateOnly(from) || !isDateOnly(to) || from > to) {
    throw new Error('analyzeDaily: rango inválido (se espera YYYY-MM-DD y from ≤ to)');
  }
  const dayMap = new Map<string, DayAnalysisRow>();
  const ensureDay = (day: string): DayAnalysisRow => {
    let d = dayMap.get(day);
    if (!d) {
      d = {
        date: day,
        servicesByCurrency: {},
        servicesCup: 0,
        salesCup: 0,
        salesWithoutValidConversionCup: false,
      };
      dayMap.set(day, d);
    }
    return d;
  };

  // Servicios → su service_date (fecha de negocio del servicio).
  for (const s of services) {
    const day = String(s.service_date || '').slice(0, 10);
    if (!isDateOnly(day) || !isWithinRange(day, from, to)) continue;
    const d = ensureDay(day);
    const cur = String(s.currency || 'CUP').toUpperCase();
    const amount = Number(s.total_amount) || 0;
    const t = d.servicesByCurrency[cur] || { total: 0, count: 0 };
    t.total = round2(t.total + amount);
    t.count += 1;
    d.servicesByCurrency[cur] = t;
    d.servicesCup = round2(d.servicesCup + amountCupEquivalent(amount, cur, s.exchange_rate));
  }

  // Ventas → su día de negocio (completed_at en BUSINESS_TIMEZONE, resuelto por el API).
  let salesWithoutRateCount = 0;
  for (const sale of sales) {
    if (!isDateOnly(sale.day) || !isWithinRange(sale.day, from, to)) continue;
    const d = ensureDay(sale.day);
    if (sale.amountCup === null) {
      d.salesWithoutValidConversionCup = true;
      salesWithoutRateCount += 1;
      continue;
    }
    d.salesCup = round2(d.salesCup + (Number(sale.amountCup) || 0));
  }

  const days = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  // Totales del período: sobre los TOTALES por día (equivalencias ya aplicadas).
  const totalServicesCup = round2(days.reduce((acc, d) => acc + d.servicesCup, 0));
  const totalSalesCup = round2(days.reduce((acc, d) => acc + d.salesCup, 0));
  const percent = totalSalesCup > 0 ? round2((totalServicesCup / totalSalesCup) * 100) : null;

  return {
    days,
    totals: { servicesCup: totalServicesCup, salesCup: totalSalesCup, percent },
    salesWithoutRateCount,
  };
}

/**
 * Porcentaje diario: servicios / ventas × 100. Ventas 0 o ausentes → null
 * («—» en la UI; nunca división entre cero).
 */
export function dailyPercent(servicesCup: number, salesCup: number): number | null {
  if (!(Number(salesCup) > 0)) return null;
  return round2((Number(servicesCup) / Number(salesCup)) * 100);
}

// ─────────────────────────────────────────────────────────────────────
// Utilidades de presentación compartidas
// ─────────────────────────────────────────────────────────────────────

/** Etiqueta legible de un rango de fechas (para filtros y encabezados PDF). */
export function periodLabel(from: string, to: string): string {
  return `${formatDateEs(from)} — ${formatDateEs(to)}`;
}

export function formatDateEs(day: string): string {
  if (!DATE_ONLY.test(day)) return day;
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y}`;
}

/** Lista legible de tipos incluidos (para filtros y encabezados PDF). */
export function typesLabel(selectedTypes: Array<{ name: string }>, allCount: number): string {
  if (selectedTypes.length === 0 || selectedTypes.length === allCount) return 'Todos los tipos de servicio';
  return selectedTypes.map(t => t.name).join(', ');
}
