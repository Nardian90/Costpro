import { useAuthStore } from '@/store';
import { useState, useEffect, useCallback, useRef } from 'react';
import type { ControlCenterReadModel } from '@/lib/control-center/schema';

/**
 * CENTRO DE CONTROL — Datos de la vista (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001;
 * evolución del rediseño 2026-10-24 de «Sistema → Salud»).
 *
 * Semántica de actualización (FASE D, conservada):
 * - La vista NO se actualiza en tiempo real: se consulta al montar y con el
 *   botón «Refrescar núcleo». No hay auto-intervalo ni caché de cliente
 *   (cache: 'no-store'): cada actualización ejecuta las comprobaciones reales.
 * - Guardia in-flight: pulsaciones repetidas (o refresco durante una carga)
 *   NO generan solicitudes paralelas redundantes.
 * - Estados expuestos al UI:
 *   - refreshState 'ok'         → Actualizado: todas las comprobaciones críticas respondieron.
 *   - refreshState 'partial'    → Actualizado parcialmente: alguna comprobación falló.
 *   - refreshState 'failed'     → Sin actualizar: la comprobación no pudo completarse.
 *   - dataStale true            → Datos anteriores: se exhibe la última lectura válida
 *                                 junto con el error de la actualización fallida.
 * - Reintentos SOLO en la carga inicial (cuando no hay datos previos); el
 *   refresco manual es de un solo intento para no ocultar la latencia real.
 * - El read model del centro de control llega como instantánea estática en la
 *   misma respuesta (controlCenter); si no está disponible, las pestañas
 *   documentales declaran «No disponible» (fail-closed, sin supuestos).
 * - La carga bajo demanda del grafo de conocimiento (?include=graph) fue
 *   RETIRADA con la pestaña Conocimiento (misión 001 del centro de control).
 */

// ─── Contrato con /api/intelligence ──────────────────────────────────────────

export interface CheckResult {
  name: string;
  status: 'ok' | 'error';
  latencyMs: number | null;
  checkedAt: string;
  detail: string;
}

export interface KnowledgeSourceInfo {
  name: string;
  path: string;
  kind: string;
  description: string;
  status: 'ok' | 'missing' | 'parse_error';
  sizeBytes: number | null;
  lastModified: string | null;
}

export interface ContentSummary {
  components: number;
  layers: number;
  appViews: number;
}

export interface HealthData {
  app: { version: string; environment: string };
  generatedAt: string;
  checks: {
    api: CheckResult;
    database: CheckResult;
    auth: CheckResult;
  };
  checkSummary: { total: number; passed: number; failed: number; status: 'ok' | 'degraded' | 'failed' };
  knowledgeSources: KnowledgeSourceInfo[];
  sourcesSummary: { total: number; ok: number; failed: number };
  contentSummary: ContentSummary | null;
  /** Read model documental del centro de control; null si no está disponible. */
  controlCenter: ControlCenterReadModel | null;
  /** Estado del artefacto documental: ok | missing | invalid. */
  controlCenterStatus: 'ok' | 'missing' | 'invalid';
}

export type RefreshState = 'idle' | 'refreshing' | 'ok' | 'partial' | 'failed';

const MAX_INITIAL_RETRIES = 3;
const RETRY_DELAY = 2_000;

export function useHealthData() {
  const [data, setData] = useState<HealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshState, setRefreshState] = useState<RefreshState>('idle');
  const [dataStale, setDataStale] = useState(false);

  const inFlightRef = useRef(false);
  const retryCountRef = useRef(0);
  const mountedRef = useRef(true);
  const hasDataRef = useRef(false);

  useEffect(() => {
    hasDataRef.current = data !== null;
  }, [data]);

  const fetchData = useCallback(async (isInitialLoad: boolean) => {
    // Guardia in-flight: nunca dos comprobaciones en paralelo (FASE D §9).
    if (inFlightRef.current) return;
    inFlightRef.current = true;

    const { token } = useAuthStore.getState();
    try {
      const response = await fetch('/api/intelligence', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });

      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        throw new Error(errorBody.message || `Error ${response.status}: ${response.statusText}`);
      }

      const json = (await response.json()) as HealthData;
      if (!mountedRef.current) return;

      setData(json);
      setError(null);
      setDataStale(false);
      setLastRefresh(new Date());
      setRefreshState(json.checkSummary?.status === 'ok' ? 'ok' : 'partial');
      retryCountRef.current = 0;
    } catch (err: any) {
      if (!mountedRef.current) return;

      // Reintentos solo en la carga inicial (sin datos previos que exhibir).
      if (isInitialLoad && retryCountRef.current < MAX_INITIAL_RETRIES) {
        retryCountRef.current += 1;
        setTimeout(() => {
          if (mountedRef.current) fetchData(true).catch(() => undefined);
        }, RETRY_DELAY * retryCountRef.current);
        return;
      }

      // Con datos previos: se conservan como «datos anteriores» + error visible (FASE D §10).
      setError(err.message || 'No se pudo completar la comprobación');
      setRefreshState('failed');
      if (hasDataRef.current) {
        setDataStale(true);
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setIsRefreshing(false);
      }
      inFlightRef.current = false;
    }
  }, []);

  /** Carga inicial (al montar la vista). */
  useEffect(() => {
    mountedRef.current = true;
    fetchData(true).catch(() => undefined);
    return () => {
      mountedRef.current = false;
    };
  }, [fetchData]);

  /** Refrescar núcleo: un solo intento, sin reintentos automáticos. */
  const refetch = useCallback(() => {
    if (inFlightRef.current) return; // pulsación repetida → sin solicitud redundante
    retryCountRef.current = 0;
    setIsRefreshing(true);
    setRefreshState('refreshing');
    fetchData(false).catch(() => undefined);
  }, [fetchData]);

  return {
    data,
    loading,
    error,
    refetch,
    lastRefresh,
    isRefreshing,
    refreshState,
    dataStale,
  };
}
