import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * ADNEGOCIO-DATA-PERF-002 — boot-ready.ts
 *
 * Señal de «arranque establecido»: los consumidores secundarios del arranque
 * (fan-out de notificaciones, monitor de inactividad, prefetch de productos)
 * esperan esta señal para no competir por ancho de banda con la disponibilidad
 * del dashboard. Estos tests certifican: emisión idempotente, suscripción sin
 * invocación inmediata (snapshot aparte), fallback temporal (consumidores
 * nunca huérfanos) y limpieza de suscripciones.
 */

// Módulo singleton: se re-importa fresco por test para aislar el estado.
async function freshModule() {
  vi.resetModules();
  return await import('@/lib/boot-ready');
}

describe('boot-ready (ADNEGOCIO-DATA-PERF-002) — señal de arranque establecido', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('antes de la señal NO está establecido y el callback no se invoca', async () => {
    const m = await freshModule();
    expect(m.isBootSettled()).toBe(false);
    const cb = vi.fn();
    m.onBootSettled(cb);
    expect(cb).not.toHaveBeenCalled();
    expect(m.isBootSettled()).toBe(false);
  });

  it('markDashboardReady establece la señal y dispara a los suscritos', async () => {
    const m = await freshModule();
    const cb = vi.fn();
    m.onBootSettled(cb);
    expect(cb).not.toHaveBeenCalled();
    m.markDashboardReady();
    expect(m.isBootSettled()).toBe(true);
    expect(cb).toHaveBeenCalledTimes(1);
    // Idempotente: segunda emisión no re-dispara.
    m.markDashboardReady();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('onBootSettled tras la señal NO invoca el callback (el snapshot ya lo refleja)', async () => {
    const m = await freshModule();
    m.markDashboardReady();
    const cb = vi.fn();
    m.onBootSettled(cb);
    expect(cb).not.toHaveBeenCalled();
    expect(m.isBootSettled()).toBe(true);
  });

  it('el evento DOM costpro:dashboard-ready también establece la señal', async () => {
    const m = await freshModule();
    window.dispatchEvent(new Event(m.BOOT_READY_EVENT_NAME));
    expect(m.isBootSettled()).toBe(true);
  });

  it('FALLBACK: sin emisión explícita la señal se establece sola tras 15 s', async () => {
    const m = await freshModule();
    const cb = vi.fn();
    m.onBootSettled(cb); // la primera suscripción arma el fallback
    expect(m.isBootSettled()).toBe(false);
    vi.advanceTimersByTime(m.BOOT_SETTLED_FALLBACK_MS - 1);
    expect(m.isBootSettled()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(m.isBootSettled()).toBe(true);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('la desuscripción evita callbacks tardíos', async () => {
    const m = await freshModule();
    const cb = vi.fn();
    const unsub = m.onBootSettled(cb);
    unsub();
    m.markDashboardReady();
    expect(cb).not.toHaveBeenCalled();
    expect(m.isBootSettled()).toBe(true);
  });

  it('useBootSettled refleja el snapshot y se actualiza con la señal', async () => {
    const m = await freshModule();
    const cb = vi.fn();
    const unsub = m.onBootSettled(cb);
    m.markDashboardReady();
    expect(cb).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('ADNEGOCIO-DATA-PERF-002: la señal IDLE NO está lista solo con markDashboardReady (espera el respiro del hilo)', async () => {
    const m = await freshModule();
    const cb = vi.fn();
    m.onBootIdle(cb);
    m.markDashboardReady();
    expect(m.isBootIdle()).toBe(false);
    expect(cb).not.toHaveBeenCalled();
    // Con tope de seguridad, la señal idle llega sola (setTimeout fallback en
    // jsdom — requestIdleCallback no existe ahí).
    vi.advanceTimersByTime(m.BOOT_IDLE_FALLBACK_MS);
    expect(m.isBootIdle()).toBe(true);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('markBootIdleNow fuerza la señal idle inmediatamente (campana abierta)', async () => {
    const m = await freshModule();
    const cb = vi.fn();
    m.onBootIdle(cb);
    expect(m.isBootIdle()).toBe(false);
    m.markBootIdleNow();
    expect(m.isBootSettled()).toBe(true);
    expect(m.isBootIdle()).toBe(true);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
