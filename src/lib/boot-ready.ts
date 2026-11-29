'use client';

import { useEffect, useState } from 'react';

/**
 * boot-ready.ts — ADNEGOCIO-DATA-PERF-002: señal de «arranque establecido».
 *
 * La vista Inicio la emite en el MISMO instante en que el dashboard presenta
 * sus datos principales (el contenido marcado con
 * `data-perf-marker="dashboard-ready"` monta). Los consumidores de datos
 * SECUNDARIOS del arranque (fan-out de notificaciones por tienda, monitor de
 * inactividad, prefetch de productos para Acciones recomendadas) esperan esta
 * señal antes de disparar sus solicitudes.
 *
 * PROBLEMA MEDIDO (línea base de esta misión, 360×800 / CPU 4× / Slow 4G,
 * CostproE2E): la apertura autenticada disparaba ~133 solicitudes de las que
 * 65 iban a Supabase — 41 del fan-out de notificaciones (1 tiendas + 20×2
 * con 20 tiendas visibles) y 16 del monitor de inactividad — COMPITIENDO por
 * el ancho de banda con el chunk del Inicio y con el RPC get_dashboard_kpis
 * que gobierna dashboard-ready. Aplazarlas NO cambia ningún dato: se muestran
 * idénticas unos segundos después (misma queryFn, misma clave, mismas reglas
 * de invalidación).
 *
 * FALLBACK: los consumidores nunca quedan huérfanos — si el dashboard no llega
 * a montar (deep-link a otra vista, error de datos) la señal se emite sola
 * tras BOOT_SETTLED_FALLBACK_MS. Ventana elegida por encima del p95 medido de
 * dashboard-ready en Slow 4G (~9-11 s) para que el fallback no reintroduzca
 * la competencia pre-gate.
 */

const BOOT_READY_EVENT = 'costpro:dashboard-ready';
export const BOOT_SETTLED_FALLBACK_MS = 15_000;
// ADNEGOCIO-DATA-PERF-002: gracia adicional para los consumidores IDLE. La
// medición mostró que disparar el fan-out EN el marcador desplazaba el tráfico
// a la ventana de la PRIMERA NAVEGACIÓN (nav frío POS/Inventario +19-31% en
// Slow 4G: el chunk de la vista competía con 41+ solicitudes). Los
// consumidores secundarios esperan boot-ready + requestIdleCallback (tope
// BOOT_IDLE_FALLBACK_MS): el badge llega en el primer respiro del hilo/red
// (instantáneo sin throttle) y la navegación inmediata conserva la tubería.
export const BOOT_IDLE_FALLBACK_MS = 2_500;

let settled = false;
let idleSettled = false;
let fallbackArmed = false;
let idleArmed = false;
const listeners = new Set<() => void>();
const idleListeners = new Set<() => void>();

function settle(): void {
  if (settled) return;
  settled = true;
  for (const l of listeners) l();
  listeners.clear();
  armIdle();
}

function settleIdle(): void {
  if (idleSettled) return;
  idleSettled = true;
  for (const l of idleListeners) l();
  idleListeners.clear();
}

function armIdle(): void {
  if (idleArmed || typeof window === 'undefined') return;
  idleArmed = true;
  // requestIdleCallback cuando existe; fallback temporal acotado si no.
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof ric === 'function') {
    ric(settleIdle, { timeout: BOOT_IDLE_FALLBACK_MS });
  } else {
    window.setTimeout(settleIdle, BOOT_IDLE_FALLBACK_MS);
  }
}

function armFallback(): void {
  if (fallbackArmed || typeof window === 'undefined') return;
  fallbackArmed = true;
  window.setTimeout(settle, BOOT_SETTLED_FALLBACK_MS);
}

if (typeof window !== 'undefined') {
  window.addEventListener(BOOT_READY_EVENT, settle, { once: true });
}

/** Emite la señal (idempotente). La llama el contenido del dashboard montado. */
export function markDashboardReady(): void {
  if (typeof window === 'undefined') return;
  settle();
}

/**
 * Suscripción para hooks React. NO invoca el callback de inmediato: el
 * snapshot inicial (`isBootSettled()`) ya refleja el estado actual.
 */
export function onBootSettled(cb: () => void): () => void {
  armFallback();
  if (settled) return () => undefined;
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Snapshot síncrono de la señal boot-ready. */
export function isBootSettled(): boolean {
  armFallback();
  return settled;
}

/**
 * Suscripción de la señal IDLE (boot-ready + primer respiro del hilo, con
 * tope BOOT_IDLE_FALLBACK_MS). Para consumidores secundarios que NO deben
 * competir ni con el primer render del Inicio ni con la navegación inmediata.
 */
export function onBootIdle(cb: () => void): () => void {
  armFallback();
  if (idleSettled) return () => undefined;
  if (!settled) {
    listeners.add(() => armIdle());
  } else {
    armIdle();
  }
  idleListeners.add(cb);
  return () => {
    idleListeners.delete(cb);
  };
}

/** Fuerza la señal idle (consumidor que pide sus datos AHORA, p. ej. campana abierta). */
export function markBootIdleNow(): void {
  if (typeof window === 'undefined') return;
  settle();
  armIdle();
  settleIdle();
}

/** Snapshot síncrono de la señal boot-idle. */
export function isBootIdle(): boolean {
  armFallback();
  return idleSettled;
}

/** Nombre del evento DOM (para consumidores no-React, p. ej. en pruebas). */
export const BOOT_READY_EVENT_NAME = BOOT_READY_EVENT;

/**
 * Hook React para consumidores que deben esperar la señal. Sin
 * useSyncExternalStore a propósito: algunos tests del repo invocan los hooks
 * como funciones planas con useEffect/useState mockeados, y los hooks
 * "oficiales" de React lanzan «Invalid hook call» fuera de render.
 */
export function useBootSettled(): boolean {
  // useState/useEffect reales o mockeados — ambos caminos son seguros.
  const [settledState, setSettledState] = useState(isBootSettled());
  useEffect(() => onBootSettled(() => setSettledState(true)), []);
  return settledState;
}

/**
 * Hook React IDLE: boot-ready + primer respiro del hilo principal. Consumidores
 * secundarios (fan-out de notificaciones, monitor de inactividad, prefetch de
 * productos) — NO compite con el primer render ni con la navegación inmediata.
 */
export function useBootIdle(): boolean {
  const [idleState, setIdleState] = useState(isBootIdle());
  useEffect(() => onBootIdle(() => setIdleState(true)), []);
  return idleState;
}
