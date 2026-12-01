/**
 * MEJORA 2.1/2.3 (ADN-OPS-SALES-IMPROVEMENTS-001) — Frescura de tasas.
 *
 * Consulta LIGERA y CACHEADA de las tasas vigentes de la tienda
 * (GET /api/store-rates → store_exchange_rates, 3 filas):
 *   · Caché por tienda con TTL corto (60 s) a nivel de módulo — cada apertura
 *     del carrito NO dispara una consulta nueva si la información sigue
 *     vigente (requisito de rendimiento del brief).
 *   · La usan: el hook de confirmación diaria (detectar cambios de tasa tras
 *     la última confirmación → aviso) y el panel de consulta «Tasas»
 *     (tasa del carrito vs tasa vigente real).
 *
 * Sin secretos ni mutaciones: lectura autenticada del propio usuario.
 */

const TTL_MS = 60_000;

interface FreshRates {
  rates: Record<string, number>;
  updatedAt: Record<string, string>;
  fetchedAt: number;
}

/** Caché por tienda (una sola entrada activa por tienda). */
let cache: { storeId: string; data: FreshRates } | null = null;

/** TTL compartido: en la ventana de 60 s, la misma tienda no vuelve a pedir. */
export function getRatesCacheTtl(): number {
  return TTL_MS;
}

/**
 * Tasas vigentes de la tienda, con caché TTL. `force=true` la omite (botón
 * «Actualizar» del panel de consulta o regeneración explícita).
 * Devuelve null cuando la consulta falla (el llamador muestra «no se pudo
 * verificar» — nunca un valor inventado).
 */
export async function fetchStoreRatesFresh(
  storeId: string | null | undefined,
  force = false,
): Promise<FreshRates | null> {
  if (!storeId) return null;
  if (!force && cache && cache.storeId === storeId && Date.now() - cache.data.fetchedAt < TTL_MS) {
    return cache.data;
  }
  try {
    // Token del store de auth en el cliente — mismo patrón que POSView usa
    // para hidratar las tasas del carrito (sin dependencia circular con el
    // hook de auth: import dinámico).
    const { useAuthStore } = await import('@/store');
    const token = useAuthStore.getState().token;
    const res = await fetch(`/api/store-rates?storeId=${storeId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data.rates !== 'object') return null;
    const fresh: FreshRates = {
      rates: (data.rates ?? {}) as Record<string, number>,
      updatedAt: (data.updated_at ?? {}) as Record<string, string>,
      fetchedAt: Date.now(),
    };
    cache = { storeId, data: fresh };
    return fresh;
  } catch {
    return null;
  }
}

/**
 * Compara dos mapas de tasas con la MISMA tolerancia canónica del módulo
 * (rates-confirmation.ts: 4 decimales).
 */
const RATE_EPSILON = 0.0001;

export function ratesMapsEqual(
  a: Record<string, number> | null | undefined,
  b: Record<string, number> | null | undefined,
): boolean {
  const ma = a ?? {};
  const mb = b ?? {};
  const keys = new Set([...Object.keys(ma), ...Object.keys(mb)]);
  for (const k of keys) {
    const va = Number(ma[k] ?? 0);
    const vb = Number(mb[k] ?? 0);
    if (Math.abs(va - vb) > RATE_EPSILON) return false;
  }
  return true;
}
