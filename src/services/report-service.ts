import { supabase } from '@/lib/supabaseClient';
import { authHeaders } from '@/services/store-api-client';
import { ReportDefinition, ReportRun } from '@/types';
import { fetchReportData, fetchReportDataPaginated } from '@/lib/reports/data-fetcher';

/** Interface for date range filter */
export interface ReportDateRange {
  from?: string;
  to?: string;
}

/** Interface for report filters */
export interface ReportFilters {
  category?: string;
  product_id?: string;
  [key: string]: unknown;
}

/** Interface for a generic report row */
export interface ReportRow {
  [key: string]: unknown;
}

/** Interface for daily aggregated row */
export interface DailyAggregatedRow {
  date: string;
  total_income?: number;
  total_expenses?: number;
}

export interface ReportScheduleConfig {
  enabled: boolean;
  frequency: 'daily' | 'weekly' | 'monthly';
  time: string; // HH:MM format
  active: boolean;
}

export const reportService = {
  /**
   * Fetch all report definitions for a store.
   */
  async getDefinitions(storeId: string): Promise<ReportDefinition[]> {
    const { data, error } = await supabase
      .from('report_definitions')
      .select('*')
      .eq('store_id', storeId)
      .order('updated_at', { ascending: false });

    if (error) throw error;
    return (data || []) as ReportDefinition[];
  },

  /**
   * Save a new report definition or update an existing one.
   *
   * PILOT-010 (Línea D): la escritura pasa por la puerta server-side
   * POST /api/reports/definitions — created_by lo fija el SERVIDOR de la
   * sesión (el campo del caller se ignora/ya no se envía). La lectura de
   * definiciones (getDefinitions) queda directa (RLS-scoped, legítima).
   */
  async saveDefinition(definition: Partial<ReportDefinition>): Promise<ReportDefinition> {
    const res = await fetch('/api/reports/definitions', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        id: definition.id,
        name: definition.name,
        type: definition.type,
        filters: definition.filters ?? {},
        date_range: definition.date_range ?? { from: '', to: '' },
        columns: definition.columns ?? [],
        ...(definition.format ? { format: definition.format } : {}),
        layout: definition.layout ?? {},
        store_id: definition.store_id,
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
      throw new Error(body?.message || body?.error || `Error HTTP ${res.status}`);
    }
    const body = (await res.json()) as { definition: ReportDefinition };
    return body.definition;
  },

  /**
   * Delete a report definition by ID.
   *
   * PILOT-010 (Línea D): por la puerta DELETE /api/reports/definitions —
   * el servidor verifica visibilidad (RLS) + ámbito de tienda antes de
   * borrar. La política «Reports unified» (FOR ALL, owner O miembro)
   * cubre DELETE (hallazgo D2: probe 204 — la migración de política
   * adicional resulta innecesaria).
   */
  async deleteDefinition(id: string): Promise<void> {
    const res = await fetch(`/api/reports/definitions?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
      throw new Error(body?.message || body?.error || `Error HTTP ${res.status}`);
    }
  },

  /**
   * Fetch all runs for a specific definition.
   */
  async getRuns(definitionId: string): Promise<ReportRun[]> {
    const { data, error } = await supabase
      .from('report_runs')
      .select('*')
      .eq('report_definition_id', definitionId)
      .order('executed_at', { ascending: false });

    if (error) throw error;
    return data as ReportRun[];
  },

  /**
   * Fetch all runs for a store (used by history dashboard).
   */
  async getStoreRuns(storeId: string, limit = 50): Promise<ReportRun[]> {
    const { data, error } = await supabase
      .from('report_runs')
      .select('*')
      .eq('store_id', storeId)
      .order('executed_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data || []) as ReportRun[];
  },

  /**
   * Log a report execution run.
   *
   * PILOT-010 (Línea D): por la puerta POST /api/reports/runs — executed_by
   * lo fija el SERVIDOR de la sesión; store_id se valida por membresía en
   * servidor. La fila de historial (store_id visible) se preserva
   * EXACTAMENTE. Fire-and-forget del caller intacto (catch → silencioso).
   */
  async logRun(params: {
    store_id: string;
    executed_by?: string; // ignorado — el servidor fija la identidad de la sesión
    parameters_snapshot: any;
    status: 'completed' | 'failed';
    file_url?: string | null;
    error_message?: string | null;
  }): Promise<void> {
    const res = await fetch('/api/reports/runs', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        store_id: params.store_id,
        parameters_snapshot: params.parameters_snapshot ?? {},
        status: params.status,
        ...(params.file_url !== undefined ? { file_url: params.file_url } : {}),
        ...(params.error_message !== undefined ? { error_message: params.error_message } : {}),
      }),
    });
    if (!res.ok) {
      // Sin éxito falso: el error se lanza (el caller histórico lo trata
      // con .catch() fire-and-forget — mismo comportamiento).
      const body = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
      throw new Error(body?.message || body?.error || `Error HTTP ${res.status}`);
    }
  },

  /**
   * Save schedule config embedded in a definition's layout field.
   *
   * PILOT-010 (Línea D): por la puerta PATCH /api/reports/definitions/
   * schedule — layout = {schedule} (mismo efecto que el UPDATE histórico).
   */
  async saveScheduleConfig(definitionId: string, scheduleConfig: ReportScheduleConfig): Promise<void> {
    const res = await fetch('/api/reports/definitions/schedule', {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({
        definition_id: definitionId,
        schedule: {
          enabled: scheduleConfig.enabled,
          frequency: scheduleConfig.frequency,
          time: scheduleConfig.time,
          active: scheduleConfig.active,
        },
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
      throw new Error(body?.message || body?.error || `Error HTTP ${res.status}`);
    }
  },

  /**
   * Trigger PDF generation via the backend API.
   */
  async generateReport(params: Partial<ReportDefinition>, token: string) {
    const response = await fetch('/api/reports/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Error de conexión' }));
      throw new Error(errorData.error || 'Error al generar el reporte');
    }

    return await response.json();
  },

  /**
   * Fetch raw data for a report (client-side).
   * Delegates to the shared `fetchReportData` from `lib/reports/data-fetcher`.
   */
  async fetchReportData(
    type: ReportDefinition['type'],
    filters: ReportFilters | undefined,
    date_range: ReportDateRange | undefined,
    store_id: string,
    limit?: number,
  ): Promise<ReportRow[]> {
    const data = await fetchReportData(supabase, {
      type,
      storeId: store_id,
      from: date_range?.from,
      to: date_range?.to,
      filters,
      limit,
    });

    return limit ? data.slice(0, limit) : data;
  },

  /**
   * Fetch aggregated daily data for chart previews (sales by day).
   */
  async fetchChartData(
    type: ReportDefinition['type'],
    store_id: string,
    date_range: ReportDateRange | undefined,
  ): Promise<{ label: string; value: number }[]> {
    try {
      const chartData = await this.fetchReportData(
        type,
        undefined,
        date_range,
        store_id,
        30,
      );

      // Aggregate by date for chart display
      const grouped: Record<string, number> = {};
      const keys = type === 'sales' ? ['total_amount', 'amount']
        : type === 'profit' ? ['profit', 'total_profit']
        : type === 'daily_income' ? ['total_income']
        : type === 'daily_expenses' ? ['total_expenses']
        : ['total_amount'];

      chartData.forEach((row: Record<string, unknown>) => {
        const dateStr = String(row['date'] || row['created_at'] || 'Sin fecha').slice(0, 10);
        const val = keys.reduce((acc: number, k) => acc + Number(row[k] || 0), 0);
        grouped[dateStr] = (grouped[dateStr] || 0) + val;
      });

      return Object.entries(grouped)
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => a.label.localeCompare(b.label));
    } catch {
      return [];
    }
  },

  /**
   * Fetch all report data using paginated chunks (memory-efficient).
   * Ideal for Excel exports with large datasets.
   */
  async fetchReportDataPaginated(
    type: ReportDefinition['type'],
    filters: ReportFilters | undefined,
    date_range: ReportDateRange | undefined,
    store_id: string,
    options?: {
      chunkSize?: number;
      onProgress?: (fetched: number, totalEstimated: number) => void;
    },
  ): Promise<ReportRow[]> {
    return fetchReportDataPaginated(supabase, {
      type,
      storeId: store_id,
      from: date_range?.from,
      to: date_range?.to,
      filters,
    }, options);
  },
};
