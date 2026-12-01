"use client";

/**
 * RatesQueryModal — Panel de consulta «Tasas» (MEJORA 2.2 —
 * ADN-OPS-SALES-IMPROVEMENTS-001).
 *
 * Consulta MANUAL y visible desde Vender y Cajero Express (ambos usan ESTE
 * MISMO componente — una sola implementación, requisito de arquitectura).
 *
 * Muestra la comparación real:
 *   · Tasa aplicada en el carrito (globalRates — fuente del POS).
 *   · Tasa vigente en la tienda (store_exchange_rates vía GET /api/store-rates,
 *     con la caché TTL de rates-freshness.ts; «Revalidar» fuerza refresh).
 *
 * Estados (del brief):
 *   · Conformes — coinciden (tolerancia canónica de 4 decimales).
 *   · Actualización disponible — difieren → botón «Actualizar tasa del carrito»:
 *     aplica la tasa VIGENTE REAL (hydrateStoreRates), recalculando los
 *     importes dependientes con los redondeos existentes del carrito.
 *   · No se pudo verificar la tasa vigente — la consulta falló (nunca se
 *     inventa un valor ni se bloquea la venta).
 *
 * La consulta puede cerrarse manteniendo la tasa actual (reglas vigentes).
 * No modifica ventas confirmadas ni documentos históricos; no persiste la
 * confirmación diaria (eso es la acción explícita del diálogo de confirmación).
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Coins, Loader2, RefreshCw, Settings2, X } from "lucide-react";
import { useCartStore } from "@/store/cart";
import { useAuthStore } from "@/store";
import { canManageStore } from "@/lib/roles";
import { fetchStoreRatesFresh } from "@/lib/pos/rates-freshness";
import { ratesEqual } from "@/lib/pos/rates-confirmation";
// El MISMO modal REAL de gestión de tasas (edición) que el diálogo de
// confirmación diaria y el botón del carrito — sin segunda implementación.
import StoreRatesModal from "./StoreRatesModal";
import { toast } from "sonner";

const RATE_LABELS: Record<string, string> = {
  USD: "Dólar (USD)",
  EUR: "Euro (EUR)",
  MLC: "MLC",
};

interface RatesQueryModalProps {
  open: boolean;
  onClose: () => void;
}

export default function RatesQueryModal({ open, onClose }: RatesQueryModalProps) {
  const storeId = useAuthStore((s) => s.user?.activeStoreId);
  const user = useAuthStore((s) => s.user);
  const cartRates = useCartStore((s) => s.globalRates);
  const hydrateStoreRates = useCartStore((s) => s.hydrateStoreRates);
  const canManageRates = canManageStore(user as never, storeId || "");
  // Gestión (edición de tasas) — solo roles con permiso, MISMO StoreRatesModal.
  const [manageOpen, setManageOpen] = useState(false);

  const [loading, setLoading] = useState(false);
  const [fresh, setFresh] = useState<{ rates: Record<string, number>; updatedAt: Record<string, string> } | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [applying, setApplying] = useState(false);

  // Al abrir: consulta la tasa vigente (caché TTL — consulta ligera).
  useEffect(() => {
    if (!open || !storeId) return;
    let cancelled = false;
    setLoading(true);
    setUnreachable(false);
    (async () => {
      const result = await fetchStoreRatesFresh(storeId, false);
      if (cancelled) return;
      if (result) {
        setFresh({ rates: result.rates, updatedAt: result.updatedAt });
      } else {
        setUnreachable(true);
        setFresh(null);
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [open, storeId]);

  const revalidar = useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
    const result = await fetchStoreRatesFresh(storeId, true);
    if (result) {
      setFresh({ rates: result.rates, updatedAt: result.updatedAt });
      setUnreachable(false);
    } else {
      setUnreachable(true);
    }
    setLoading(false);
  }, [storeId]);

  // freshRates se computa siempre (los hooks van antes de cualquier
  // early-return — reglas de React).

  const freshRates = fresh?.rates ?? null;
  const cartEntries = Object.entries(cartRates ?? {}).filter(([, v]) => typeof v === "number" && v > 0);
  const allCurrencies = Array.from(new Set([...Object.keys(cartRates ?? {}), ...Object.keys(freshRates ?? {})]))
    .filter(c => cartRates?.[c] != null || freshRates?.[c] != null);
  const conformes = freshRates ? ratesEqual(cartRates ?? {}, freshRates) : false;
  const hayDiferencia = freshRates && !conformes && (allCurrencies.length > 0);

  const fmt = (v: number | null | undefined) =>
    v == null
      ? "—"
      : v.toLocaleString("es-CU", { maximumFractionDigits: 4 });

  const fmtUpdated = (iso?: string) => {
    if (!iso) return null;
    try {
      return new Date(iso).toLocaleString("es-CU", { dateStyle: "short", timeStyle: "short" });
    } catch { return null; }
  };

  /** Aplica la tasa VIGENTE REAL al carrito (acción explícita del usuario). */
  const aplicarTasaVigente = useCallback(async () => {
    if (!freshRates) return;
    setApplying(true);
    try {
      hydrateStoreRates(freshRates);
      toast.success("Tasa del carrito actualizada", {
        description: "Los importes dependientes se recalculan con la tasa vigente y los redondeos existentes.",
      });
    } finally {
      setApplying(false);
    }
  }, [freshRates, hydrateStoreRates]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[210] flex items-center justify-center p-4 bg-background/90 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rates-query-title"
    >
      <div className="w-full max-w-md bg-card border border-border/50 rounded-3xl shadow-2xl p-5">
        <div className="flex items-start gap-3 mb-4">
          <div className="w-10 h-10 rounded-full bg-amber-500/10 flex items-center justify-center shrink-0">
            <Coins className="w-5 h-5 text-amber-500" />
          </div>
          <div className="flex-1">
            <h2 id="rates-query-title" className="text-sm font-black uppercase leading-snug">
              Consulta de tasas de cambio
            </h2>
            <p className="text-[10px] text-muted-foreground mt-1">
              Tasa aplicada en el carrito frente a la vigente en la tienda (Inteligencia Cambiaria / configuración).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted"
            aria-label="Cerrar consulta de tasas"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabla de comparación (del brief: tasa del carrito vs vigente) */}
        <div className="rounded-xl border border-border/50 bg-muted/30 px-3 py-2.5 mb-3">
          <div className="grid grid-cols-2 gap-2 text-[9px] font-black uppercase text-muted-foreground mb-1.5">
            <span>Tasa del carrito</span>
            <span>Tasa vigente</span>
          </div>
          {allCurrencies.length === 0 ? (
            <p className="text-[11px] text-muted-foreground py-1">
              No hay tasas configuradas en el carrito ni en la tienda.
            </p>
          ) : (
            <div className="space-y-1">
              {allCurrencies.map((cur) => {
                const cartVal = Number(cartRates?.[cur] ?? 0);
                const freshVal = freshRates ? Number(freshRates[cur] ?? 0) : null;
                const upd = fmtUpdated(fresh?.updatedAt?.[cur]);
                const difiere = freshVal != null && Math.abs(cartVal - freshVal) > 0.0001 && cartVal > 0 && freshVal > 0;
                return (
                  <div key={cur} className="grid grid-cols-[auto_1fr_1fr] items-center gap-2 text-xs">
                    <span className="font-bold min-w-[52px]">{RATE_LABELS[cur] || cur}</span>
                    <span className={`font-mono font-black tabular-nums ${difiere ? "text-amber-500" : ""}`}>
                      {cartVal > 0 ? `${fmt(cartVal)} CUP` : "—"}
                    </span>
                    <span className="font-mono font-black tabular-nums text-right">
                      {loading ? "…" : freshVal != null ? `${fmt(freshVal)} CUP` : "s/v"}
                      {upd && <span className="ml-1.5 text-[9px] font-normal text-muted-foreground">act. {upd}</span>}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Estados posibles del brief */}
        {loading ? (
          <div className="flex items-center gap-2 rounded-xl border border-border/50 px-3 py-2.5 text-[11px] text-muted-foreground" aria-live="polite">
            <Loader2 className="w-4 h-4 animate-spin" />
            Verificando la tasa vigente…
          </div>
        ) : unreachable ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5" role="status">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                No se pudo verificar la tasa vigente.
              </p>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                El carrito continúa con la tasa aplicada actual. Puedes reintentar la consulta.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void revalidar()}
              className="rounded-lg border border-border px-2.5 py-1.5 text-[10px] font-black uppercase hover:bg-muted flex items-center gap-1.5 shrink-0 min-h-[36px]"
              aria-label="Reintentar la consulta de la tasa vigente"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reintentar
            </button>
          </div>
        ) : conformes ? (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5" role="status">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
              Tasas conformes: el carrito usa la tasa vigente de la tienda.
            </p>
          </div>
        ) : hayDiferencia ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 space-y-2" role="status">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400 flex-1">
                Existe una actualización disponible: la tasa vigente de la tienda difiere de la aplicada en el carrito.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void aplicarTasaVigente()}
              disabled={applying}
              className="w-full min-h-[44px] px-4 rounded-xl bg-amber-500 text-white text-xs font-black uppercase hover:bg-amber-500/90 disabled:opacity-50 flex items-center justify-center gap-2"
              aria-label="Actualizar la tasa del carrito con la vigente"
            >
              {applying ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              {applying ? "Actualizando…" : "Actualizar tasa del carrito"}
            </button>
          </div>
        ) : null}

        {/* Gestión de tasas (edición) — solo roles con permiso; mismo StoreRatesModal
            del diálogo de confirmación diaria y del carrito. Al guardar ahí, el
            panel refleja la nueva vigencia al reabrir. */}
        {canManageRates && (
          <button
            type="button"
            onClick={() => setManageOpen(true)}
            className="w-full min-h-[36px] mt-2 rounded-xl border border-border text-[10px] font-black uppercase hover:bg-muted flex items-center justify-center gap-1.5"
            aria-label="Revisar o actualizar las tasas de la tienda"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Revisar o actualizar tasas
          </button>
        )}

        {/* Cierre manteniendo la tasa actual */}
        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[36px] mt-2 text-[10px] font-bold uppercase text-muted-foreground hover:text-foreground"
        >
          Cerrar y mantener la tasa actual
        </button>
        <p className="text-[9px] text-muted-foreground text-center mt-1">
          La consulta no modifica ventas confirmadas ni documentos históricos.
        </p>
      </div>

      {/* MISMO StoreRatesModal de gestión (reutilización, no segunda implementación). */}
      <StoreRatesModal
        open={manageOpen}
        onClose={() => setManageOpen(false)}
      />
    </div>
  );
}
