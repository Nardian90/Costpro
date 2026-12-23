'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuthStore } from '@/store';
import type { EngineeringControlResponse } from '@/lib/engineering-control/schema';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Hook del read model.
 *
 * Sirve la proyección generada desde /api/system/engineering-control (solo
 * lectura, admin). Misma semántica de refresco que useHealthData: consulta al
 * montar y con el botón, sin auto-intervalo, con guardia in-flight. El estado
 * del modelo nunca se muta desde el cliente: el simulador de escenarios vive
 * aparte (estado local de selección) y NO toca este hook.
 */

export type ModelLoadState = 'idle' | 'loading' | 'ok' | 'error';

const MAX_INITIAL_RETRIES = 2;
const RETRY_DELAY = 2_000;

export function useEngineeringModel() {
  const [data, setData] = useState<EngineeringControlResponse | null>(null);
  const [loadState, setLoadState] = useState<ModelLoadState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<Date | null>(null);

  const inFlightRef = useRef(false);
  const retryCountRef = useRef(0);
  const mountedRef = useRef(true);

  const fetchData = useCallback(async (isInitialLoad: boolean) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;

    const { token } = useAuthStore.getState();
    try {
      const response = await fetch('/api/system/engineering-control', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        throw new Error(errorBody.message || `Error ${response.status}: ${response.statusText}`);
      }
      const json = (await response.json()) as EngineeringControlResponse;
      if (!mountedRef.current) return;
      setData(json);
      setError(null);
      setLastSync(new Date());
      setLoadState('ok');
      retryCountRef.current = 0;
    } catch (err: any) {
      if (!mountedRef.current) return;
      if (isInitialLoad && retryCountRef.current < MAX_INITIAL_RETRIES) {
        retryCountRef.current += 1;
        setTimeout(() => {
          if (mountedRef.current) fetchData(true).catch(() => undefined);
        }, RETRY_DELAY * retryCountRef.current);
        return;
      }
      setError(err.message || 'No se pudo cargar el modelo de ingeniería');
      setLoadState('error');
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    fetchData(true).catch(() => undefined);
    return () => {
      mountedRef.current = false;
    };
  }, [fetchData]);

  /** Re-sincronizar con las fuentes (una sola lectura). */
  const refetch = useCallback(() => {
    if (inFlightRef.current) return;
    setLoadState('loading');
    fetchData(false).catch(() => undefined);
  }, [fetchData]);

  return { data, loadState, error, refetch, lastSync };
}
