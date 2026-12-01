"use client";

/**
 * TransferModeSelector — MEJORA 3.2 (ADN-OPS-SALES-IMPROVEMENTS-001).
 *
 * Selector de modalidad de la transferencia en el cobro de la venta, UNA sola
 * implementación compartida por el Modo Carrito (Vender) y Cajero Express:
 *
 *   · Opción A «Transferencia recibida» (PREDETERMINADA): el flujo histórico
 *     — exige número de operación por fila + datos del pagador.
 *   · Opción B «Crear cuenta por cobrar»: venta a empresa cuyo pago DEMORARÁ
 *     — registra la venta con la transferencia PENDIENTE; la deuda nace ligada
 *     a la venta en Cuentas por Cobrar (cobro posterior), sin exigir un número
 *     de transferencia inexistente. Cliente obligatorio (nombre/CI/teléfono
 *     se siguen pidiendo: la deuda necesita deudor identificado).
 *
 * Solo cambia los campos y reglas correspondientes (A → referencias
 * obligatorias; B → deuda + cobro posterior); el resto del cobro no se altera.
 */

import { BanknoteArrowDown, ReceiptText } from "lucide-react";
import { cn } from "@/lib/utils";

interface TransferModeSelectorProps {
  pending: boolean;
  onChange: (pending: boolean) => void;
  disabled?: boolean;
}

export function TransferModeSelector({ pending, onChange, disabled }: TransferModeSelectorProps) {
  const options: Array<{
    value: boolean;
    icon: React.ReactNode;
    label: string;
    hint: string;
  }> = [
    {
      value: false,
      icon: <BanknoteArrowDown className="w-4 h-4 shrink-0" aria-hidden="true" />,
      label: "Transferencia recibida",
      hint: "Predeterminada — la transferencia ya se realizó: N.º de operación por pago y datos del pagador.",
    },
    {
      value: true,
      icon: <ReceiptText className="w-4 h-4 shrink-0" aria-hidden="true" />,
      label: "Crear cuenta por cobrar",
      hint: "Venta a empresa con pago demorado: se registra la deuda ligada a esta venta (cobro posterior desde Cuentas por Cobrar), sin número de transferencia.",
    },
  ];

  return (
    <div className="space-y-1.5" data-testid="transfer-mode-selector">
      <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
        Modalidad de la transferencia
      </p>
      <div className="grid gap-2" role="radiogroup" aria-label="Modalidad de la transferencia">
        {options.map(opt => {
          const active = pending === opt.value;
          return (
            <button
              key={String(opt.value)}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onChange(opt.value)}
              className={cn(
                "text-left rounded-xl border p-3 transition-colors disabled:opacity-60 min-h-[44px]",
                active
                  ? "border-primary bg-primary/10"
                  : "border-border bg-card hover:border-primary/40",
              )}
            >
              <span className="flex items-center gap-2">
                <span className={cn("w-7 h-7 rounded-lg flex items-center justify-center shrink-0", active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>
                  {opt.icon}
                </span>
                <span className="text-xs font-black uppercase tracking-wide">{opt.label}</span>
                {opt.value === false && (
                  <span className="ml-auto text-[9px] font-bold text-muted-foreground uppercase tracking-widest">
                    Predeterminada
                  </span>
                )}
              </span>
              <span className="block text-[11px] text-muted-foreground leading-snug mt-1 pl-9">
                {opt.hint}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
