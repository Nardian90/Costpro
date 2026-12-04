"use client";

/**
 * MISIÓN CAJERO-EXPRESS-COBRAR (2026-12-04) — modal «Descuadre de tasa»
 * compartido por el Modo Carrito (POSView) y Cajero Express (POSExpressMode).
 *
 * ORIGEN COMÚN: el markup vivía inline en POSView; Express NO lo renderizaba
 * y su checkout quedaba PAUSADO en silencio (startCheckout → setShowRateWarning
 * + return) cuando el pago multimoneda desviaba >2% de la tasa: el usuario
 * pulsaba Confirmar y «no pasaba nada». Extraído a un componente único para
 * que ambos modos de venta muestren EL MISMO modal con EL MISMO comportamiento
 * (editar tasas que se arrastran, cancelar o confirmar la venta con la
 * diferencia como incidencia 'rate_difference').
 *
 * Solo presentación: el estado y los handlers viven en usePOSCheckout del
 * consumidor — este componente no introduce ninguna regla de negocio.
 */
import { AlertTriangle } from "lucide-react";
import { Portal } from "@/components/ui/Portal";

export interface POSRateWarningData {
  totalCup: number;
  totalPaidCup: number;
  diff: number;
  pctDiff: number;
  usdRate: number;
  currentRates: Record<string, number>;
}

interface POSRateWarningModalProps {
  data: POSRateWarningData | null;
  onCancel: () => void;
  onConfirm: () => void;
  onUpdateRate: (currency: string, rate: number) => void;
}

export function POSRateWarningModal({
  data,
  onCancel,
  onConfirm,
  onUpdateRate,
}: POSRateWarningModalProps) {
  if (!data) return null;
  return (
    <Portal>
      <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-background/90 backdrop-blur-sm" onClick={onCancel}>
        <div className="w-full max-w-md bg-card border border-border/50 rounded-3xl shadow-2xl p-5" onClick={e => e.stopPropagation()}>
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-full bg-amber-500/15 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
            </div>
            <div>
              <h2 className="text-sm font-black uppercase">Descuadre de tasa</h2>
              <p className="text-[10px] text-muted-foreground">El pago no cuadra con la tasa actual</p>
            </div>
          </div>

          <div className="space-y-2 text-xs mb-4">
            <div className="flex justify-between"><span className="text-muted-foreground">Total venta:</span><span className="font-mono font-black">{data.totalCup.toFixed(2)} CUP</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Total pagado (CUP):</span><span className="font-mono font-black">{data.totalPaidCup.toFixed(2)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Diferencia:</span><span className="font-mono font-black text-amber-500">{data.diff.toFixed(2)} ({data.pctDiff.toFixed(1)}%)</span></div>
          </div>

          {/* Tasas editables */}
          <div className="space-y-2 mb-4">
            <p className="text-[10px] font-black uppercase text-muted-foreground">Tasas (editables — se arrastran):</p>
            {Object.entries(data.currentRates).map(([cur, rate]) => (
              <div key={cur} className="flex items-center gap-2">
                <span className="text-xs font-bold w-12">1 {cur} =</span>
                <input
                  type="number"
                  value={rate}
                  onChange={(e) => onUpdateRate(cur, parseFloat(e.target.value) || 0)}
                  className="flex-1 bg-background border border-border/50 rounded-lg px-2 py-2 text-xs font-bold"
                  aria-label={`Tasa ${cur}`}
                />
                <span className="text-xs font-bold">CUP</span>
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 min-h-[44px] px-4 rounded-xl border border-border text-xs font-black uppercase hover:bg-muted"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-primary text-primary-foreground text-xs font-black uppercase hover:bg-primary/90"
            >
              Confirmar venta
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
