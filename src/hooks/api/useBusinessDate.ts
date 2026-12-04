'use client';

/**
 * useBusinessDate — CONTRATO CLIENTE DEL DÍA DE NEGOCIO (PILOT-005).
 *
 * Serves the canonical business date (America/Havana) from `/api/business-date`
 * so forms NEVER compute the date with their own tzdata (browser ICU is NOT an
 * authority — see docs/audits/ADNEGOCIO-ARCH-INVENTORY-PILOT-005).
 *
 * Caché y actualización (requisitos de la misión §5):
 *  · staleTime DINÁMICO: expira ANTES de la próxima transición de zona
 *    (`nextTransitionUtc`) con margen de seguridad — el día de ayer jamás
 *    sobrevive a la medianoche Habana en la caché.
 *  · refetch al recuperar conectividad y al enfocar la ventana (reabrir
 *    sesión / volver a la pestaña).
 *  · Un único consumidor de red compartido por todos los formularios
 *    (React Query deduplica) — sin solicitudes redundantes por formulario.
 *  · tope de frescura duro (refetchInterval) como red de seguridad si el
 *    runtime no dispara focus/reconnect.
 *
 * Falta de la fuente temporal (fail-closed, misión §5):
 *  · `error` + `isUnavailable` quedan expuestos: los formularios que necesitan
 *    fecha muestran error accionable y NO generan operaciones con una fecha no
 *    validada; las consultas de solo lectura siguen disponibles.
 *  · JAMÁS se recurre a la fecha del navegador como fallback.
 */

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-fetch';

export interface BusinessDateInfo {
  /** Fecha de negocio canónica ISO `YYYY-MM-DD`. */
  businessDate: string;
  /** `America/Havana`. */
  timezone: string;
  /** Instante UTC de referencia del servidor (ISO). */
  serverInstant: string;
  /** Versión IANA de las reglas que produjeron la fecha (p. ej. '2026f'). */
  rulesVersion: string;
  /** Próxima transición de zona (ISO UTC) o null si no hay. */
  nextTransitionUtc: string | null;
  /** 'db' = RPC de la BD (autoridad del gate). 'server-rules' = módulo TS (misma data, compatibilidad transicional). */
  source: 'db' | 'server-rules';
}

/** Margen de seguridad: la caché vence 90 s ANTES de la próxima transición. */
const TRANSITION_SAFETY_MS = 90_000;
/** Frescura mínima y máxima del contrato. */
const MIN_STALE_MS = 30_000;
const MAX_STALE_MS = 6 * 60 * 60 * 1000;
/** Red de seguridad: refetch periódico aunque no haya focus/reconnect. */
const REFETCH_INTERVAL_MS = 5 * 60 * 1000;

function staleTimeFor(info: BusinessDateInfo, fetchedAtMs: number): number {
  const base = MIN_STALE_MS;
  if (info.nextTransitionUtc) {
    const transitionAt = Date.parse(info.nextTransitionUtc);
    const untilTransition = transitionAt - TRANSITION_SAFETY_MS - fetchedAtMs;
    if (Number.isFinite(untilTransition)) {
      return Math.min(MAX_STALE_MS, Math.max(base, untilTransition));
    }
  }
  return MAX_STALE_MS;
}
export interface UseBusinessDateResult {
  /** Info canónica, o undefined mientras resuelve / si falla. */
  data: BusinessDateInfo | undefined;
  /** Día de negocio canónico ('YYYY-MM-DD') o undefined. */
  businessDate: string | undefined;
  /** true mientras no hay valor disponible aún. */
  isLoading: boolean;
  /** true si la fuente temporal FALLÓ (fail-closed: bloquear operaciones fechadas). */
  isUnavailable: boolean;
  /** Error del último intento (acciónable). */
  error: Error | null;
  /** Refetch manual (p. ej. al recuperar conectividad de forma no estándar). */
  refetch: () => void;
}

export function useBusinessDate(): UseBusinessDateResult {
  const query = useQuery<BusinessDateInfo>({
    queryKey: ['business-date'],
    queryFn: async () => {
      const info = await apiFetch<BusinessDateInfo>('/api/business-date', {
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!info?.businessDate || !/^\d{4}-\d{2}-\d{2}$/.test(info.businessDate)) {
        throw new Error('ERR_BUSINESS_DATE_UNAVAILABLE: respuesta del contrato sin fecha válida');
      }
      return info;
    },
    staleTime: (query) => {
      // staleTime dinámico por respuesta (React Query v5: setter sobre la Query).
      // La caché vence 90 s ANTES de la próxima transición → el día de ayer
      // jamás sobrevive a la medianoche Habana.
      const info = query.state.data as BusinessDateInfo | undefined;
      if (!info?.nextTransitionUtc) return MAX_STALE_MS;
      const fetchedAt = query.state.dataUpdatedAt || Date.now();
      return staleTimeFor(info, fetchedAt);
    },
    refetchInterval: REFETCH_INTERVAL_MS,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 2,
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
  });

  return {
    data: query.data,
    businessDate: query.data?.businessDate,
    isLoading: query.isLoading,
    isUnavailable: query.isError,
    error: query.error as Error | null,
    refetch: () => {
      void query.refetch();
    },
  };
}
