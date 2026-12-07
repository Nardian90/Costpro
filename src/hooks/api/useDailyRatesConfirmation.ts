'use client';

/**
 * MISIÓN-TASAS (2026-10-17) — useDailyRatesConfirmation
 *
 * Controla el recordatorio preventivo de confirmación de tasas de cambio:
 * la PRIMERA vez que el usuario abre el carrito POS en cada DÍA OPERATIVO
 * (día de negocio America/Havana) por tienda, se pide confirmar que las
 * tasas vigentes siguen correctas — evita vender con tasas desactualizadas
 * por olvido.
 *
 * MEJORA 2.1 (ADN-OPS-SALES-IMPROVEMENTS-001) — control de aparición:
 *   · Primera venta del día → se muestra el diálogo (comportamiento vigente).
 *   · Ventas siguientes SIN cambios → NO se muestra automáticamente: la
 *     sesión recuerda (por día de negocio y tienda) que ya se presentó, y la
 *     confirmación persistida evita molestar de nuevo. Ver el modal ≠ haber
 *     confirmado: la memoria de sesión solo silencia la repetición del aviso
 *     inicial; nunca escribe una confirmación.
 *   · Cambio de tasa tras la última confirmación → aviso (rates_changed):
 *     la comparación usa las tasas VIGENTES frescas (caché TTL de
 *     rates-freshness.ts, revalidada al abrir el carrito), no una copia
 *     posible estancada del carrito. Una confirmación anterior jamás oculta
 *     una modificación posterior de las tasas.
 *   · «Revalidate» es una consulta LIGERA cacheada (3 filas, TTL 60 s):
 *     abrir el carrito repetidamente no dispara consultas nuevas mientras
 *     la información siga vigente (requisito de rendimiento del brief).
 *
 * Persistencia: tabla `user_preferences` del SERVIDOR (hook canónico
 * useUserPreferences, cross-device, RLS por usuario) con clave
 * `rates-confirmation:<storeId>:<YYYY-MM-DD>`. La caducidad diaria es
 * estructural (la clave cambia cada día) y la confirmación es idempotente
 * (PK user_id + preference_key). NO depende de localStorage.
 *
 * Reglas:
 *   - Confirmación válida del día → no se vuelve a molestar al abrir/cerrar
 *     el carrito repetidamente.
 *   - Tasas modificadas DESPUÉS de confirmar → se vuelve a pedir
 *     ('rates_changed'): una confirmación anterior jamás oculta un cambio.
 *   - Cada confirmación queda auditada (rates_confirmed en audit_logs).
 *   - La confirmación NO modifica las tasas: solo deja constancia.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { useAuthStore } from '@/store';
import { useCartStore } from '@/store/cart';
import { useUserPreferences } from '@/hooks/useUserPreferences';
import { todayBusinessDay } from '@/lib/cash-report/period-attribution';
import {
  ratesConfirmationKey,
  evaluateRatesConfirmation,
  buildRatesConfirmationRecord,
  ratesEqual,
  type RatesConfirmationRecord,
  type RatesConfirmationNeededReason,
} from '@/lib/pos/rates-confirmation';
import { fetchStoreRatesFresh } from '@/lib/pos/rates-freshness';
// PILOT-008: la constancia de confirmación de tasas se registra por la
// ruta autenticada /api/audit/events (actor = sesión, tienda validada,
// shape de monedas/tasas validado) — el módulo de cliente fue retirado.
import { apiFetch } from '@/lib/api-fetch';
import { canManageStore } from '@/lib/roles';

/** Clave de «ya presentado hoy» (memoria de SESIÓN, nunca persistente). */
const seenKey = (storeId: string, businessDay: string) =>
  `costpro:rates-seen:${storeId}:${businessDay}`;

function readSeenToday(storeId: string, businessDay: string): boolean {
  if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(seenKey(storeId, businessDay)) === '1';
  } catch {
    return false;
  }
}

function writeSeenToday(storeId: string, businessDay: string): void {
  if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') return;
  try {
    window.sessionStorage.setItem(seenKey(storeId, businessDay), '1');
  } catch {
    /* sesión privada: la memoria no persiste, el diálogo reaparece — fail-safe */
  }
}

export function useDailyRatesConfirmation(storeId: string | undefined) {
  // Día de negocio actual (America/Havana) — el mismo criterio canónico que
  // cash-report/period-attribution usa para atribuir ventas al día.
  const businessDay = todayBusinessDay();
  const prefKey = useMemo(
    () => (storeId ? ratesConfirmationKey(storeId, businessDay) : ''),
    [storeId, businessDay],
  );

  const { value: record, update, loading } = useUserPreferences<
    RatesConfirmationRecord | null
  >(prefKey, null);

  // globalRates = copia hidratada de store_exchange_rates (fuente real del POS)
  const globalRates = useCartStore((s) => s.globalRates);
  const user = useAuthStore((s) => s.user);

  // ── MEJORA 2.1: tasas VIGENTES frescas (caché TTL) ──
  // Revalidadas al abrir el carrito / al consultar el panel «Tasas». La
  // comparación de cambio usa estas tasas (nunca una copia estancada); si la
  // consulta falla, se usa la copia del carrito (fail-open informativo).
  const [freshRates, setFreshRates] = useState<Record<string, number> | null>(null);
  const [ratesUnreachable, setRatesUnreachable] = useState(false);

  const revalidate = useCallback(async (force = false) => {
    if (!storeId) return;
    const fresh = await fetchStoreRatesFresh(storeId, force);
    if (fresh) {
      setFreshRates(fresh.rates);
      setRatesUnreachable(false);
    } else {
      setRatesUnreachable(true);
    }
  }, [storeId]);

  // "Continuar sin confirmar" solo silencia por SESIÓN: no persiste ninguna
  // confirmación, así que al reabrir el carrito vuelve a preguntar.
  const [sessionDismissed, setSessionDismissed] = useState(false);
  const confirmingRef = useRef(false);
  const [confirming, setConfirming] = useState(false);

  // Comparación con las tasas más frescas disponibles (vigentes reales);
  // fallback a la copia del carrito si no se pudo verificar.
  const comparisonRates = freshRates ?? globalRates;

  const evaluation = useMemo(() => {
    if (!storeId) return { needed: false as const, reason: null };
    return evaluateRatesConfirmation(record, comparisonRates, { businessDay, storeId });
  }, [record, comparisonRates, businessDay, storeId]);

  // ── MEJORA 2.1: matriz de aparición del brief ──
  // · not_confirmed → solo si NO se presentó ya hoy (primera venta del día)
  //   y el usuario no lo descartó en esta sesión.
  // · rates_changed → SIEMPRE avisa (nueva tasa registrada en la tienda tras
  //   la última confirmación — verificación con tasas frescas).
  const seenToday = storeId ? readSeenToday(storeId, businessDay) : false;
  const canManageRates = canManageStore(user as never, storeId || '');

  const showDialog =
    !!storeId &&
    !loading &&
    evaluation.needed &&
    (evaluation.reason === 'rates_changed'
      ? true
      : !seenToday && !sessionDismissed);

  /** Marca el diálogo como presentado hoy (memoria de sesión, NO confirmación). */
  const markSeen = useCallback(() => {
    if (storeId) writeSeenToday(storeId, businessDay);
  }, [storeId, businessDay]);

  /** Acción A: confirmar tasas vigentes (persistente + auditable, idempotente). */
  const confirm = useCallback(async (): Promise<boolean> => {
    if (!storeId || confirmingRef.current) return false;
    confirmingRef.current = true;
    setConfirming(true);
    try {
      await update(buildRatesConfirmationRecord(storeId, businessDay, globalRates));
      // Doble-write defensivo: si el upsert de preferencia falla, el estado
      // local ya lo refleja; la auditoría se intenta siempre (la ruta
      // responde 500 si el evento NO quedó registrado — sin confirmación
      // falsa; un fallo de red no revierte la confirmación ya persistida).
      try {
        await apiFetch('/api/audit/events', {
          method: 'POST',
          body: JSON.stringify({
            type: 'rates_confirmed',
            storeId,
            businessDay,
            rates: { ...globalRates },
            reason: null,
          }),
        });
      } catch { /* la confirmación ya está persistida; la auditoría fallida queda observable server-side */ }
      setSessionDismissed(false);
      markSeen();
      return true;
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
  }, [storeId, businessDay, globalRates, update, markSeen]);

  /** Cerrar sin confirmar (no persiste confirmación; reaparece mañana o ante cambio). */
  const dismiss = useCallback(() => {
    setSessionDismissed(true);
    markSeen();
  }, [markSeen]);

  return {
    showDialog,
    reason: evaluation.reason as RatesConfirmationNeededReason | null,
    businessDay,
    /** Tasas para el diálogo: las más frescas verificadas (o las del carrito). */
    rates: comparisonRates,
    confirming,
    confirm,
    dismiss,
    markSeen,
    canManageRates,
    // ── MEJORA 2.1 ──
    /** Revalida las tasas vigentes (consulta ligera con caché TTL). */
    revalidate,
    /** No se pudo verificar la tasa vigente en la última revalidación. */
    ratesUnreachable,
    /** ¿Las tasas del carrito difieren de las vigentes? (panel «Tasas»). */
    cartRatesDiffer: !!storeId && !ratesEqual(globalRates ?? {}, freshRates ?? {}),
  };
}
