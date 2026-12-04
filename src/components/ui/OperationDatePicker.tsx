'use client';

import React, { useMemo, useState } from 'react';
import { CalendarClock, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useGlobalOperationDate, validateOperationDate } from '@/hooks/api/useGlobalOperationDate';
import { useBusinessDate } from '@/hooks/api/useBusinessDate';
import { format } from 'date-fns';

interface OperationDatePickerProps {
  value: string;
  onChange: (isoDate: string) => void;
  label?: string;
  className?: string;
  /** Si true, muestra el bloque de error inline. Default: true */
  showErrorInline?: boolean;
  /** UUID de la tienda activa para validación per-store. Si se omite, usa global. */
  storeId?: string | null;
  /** MISIÓN FECHA OPERATIVA (2026-10-17): fecha máxima permitida ('YYYY-MM-DD')
   *  — en Vender = hoy (Habana). Opcional: los consumidores anteriores no la
   *  pasan y conservan el comportamiento original (sin tope visual).
   *  Nota de accesibilidad: el id del input se compone con el label para no
   *  duplicar ids cuando hay dos pickers montados a la vez (p.ej. POS + modal). */
  max?: string;
  /** Id único del input (default derivado del label). */
  inputId?: string;
}

/**
 * Selector de fecha de operación con validación forward-only PER-STORE.
 *
 * - El `min` del input se establece automáticamente a la fecha MAX de la tienda.
 * - Si el usuario intenta saltarse la restricción (via teclado), muestra error inline.
 * - El padre puede usar `useOperationDateValidation` para validar antes de enviar.
 *
 * Reutilizado por: SalesCatalogCheckoutModal, CreateTransferModal,
 * TransferDetailsModal (confirm), ReceptionForm, InventoryAdjustmentModal.
 */
export function OperationDatePicker({
  value,
  onChange,
  label = 'Fecha de operación',
  className,
  showErrorInline = true,
  storeId,
  max,
  inputId,
}: OperationDatePickerProps) {
  const { data: globalDateInfo, isLoading } = useGlobalOperationDate(storeId);
  // PILOT-005 (contrato central del día de negocio): el valor servido por
  // /api/business-date es el tope AUTORITATIVO cuando está disponible (la
  // fuente del servidor puede refrescar a medianoche Habana en sesiones
  // longevas; el prop `max` local queda como fallback optimista mientras
  // carga). Ambos derivan de la MISMA tabla de reglas versionada.
  const { data: businessDateInfo, isUnavailable: businessDateUnavailable } = useBusinessDate();
  const effectiveMax = businessDateInfo?.businessDate || max;
  const [touched, setTouched] = useState(false);

  const minAllowedDate = globalDateInfo?.minAllowedDate
    ? format(new Date(globalDateInfo.minAllowedDate), 'yyyy-MM-dd')
    : undefined;

  const validation = useMemo(
    () => validateOperationDate(value, globalDateInfo?.minAllowedDate || null, effectiveMax || null),
    [value, globalDateInfo?.minAllowedDate, effectiveMax],
  );

  const showValidationError = touched && !validation.valid && showErrorInline;
  const inputElementId = inputId || 'operation-date-input';

  return (
    <div className={cn('space-y-1.5', className)}>
      <label
        htmlFor={inputElementId}
        className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-muted-foreground"
      >
        <CalendarClock className="w-3.5 h-3.5" />
        {label}
      </label>
      <input
        id={inputElementId}
        type="date"
        value={value}
        min={minAllowedDate}
        max={effectiveMax}
        onChange={(e) => {
          setTouched(true);
          onChange(e.target.value);
        }}
        className={cn(
          'w-full px-3 py-2 rounded-xl border bg-background text-xs font-bold outline-none transition-all',
          showValidationError
            ? 'border-destructive/50 focus:ring-2 focus:ring-destructive/20'
            : 'border-border focus:ring-2 focus:ring-primary/20 focus:border-primary/30',
        )}
      />
      {/* PILOT-005: señal accionable si la fuente temporal canónica falló
          (fail-closed — no se recurre a la fecha del navegador). */}
      {businessDateUnavailable && showErrorInline && (
        <div className="flex items-start gap-1.5 text-[10px] text-destructive bg-destructive/5 border border-destructive/20 rounded-lg p-2">
          <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
          <span className="font-medium leading-relaxed">
            No se pudo verificar la fecha de negocio con el servidor. Reintenta antes de registrar la operación.
          </span>
        </div>
      )}
      {isLoading && (
        <p className="text-[10px] text-muted-foreground">Cargando fecha mínima...</p>
      )}
      {!isLoading && minAllowedDate && (
        <p className="text-[10px] text-muted-foreground leading-relaxed">
          Fecha mínima permitida: <strong className="text-foreground">{minAllowedDate}</strong>
          {' '}· Política de secuencia global (forward-only)
        </p>
      )}
      {showValidationError && validation.error && (
        <div className="flex items-start gap-1.5 text-[10px] text-destructive bg-destructive/5 border border-destructive/20 rounded-lg p-2">
          <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
          <span className="font-medium leading-relaxed">{validation.error}</span>
        </div>
      )}
    </div>
  );
}

/**
 * Hook auxiliar para componentes que necesitan formatear la fecha
 * antes de enviarla al RPC.
 *
 * Recibe un string 'YYYY-MM-DD' (de un input type="date")
 * y retorna un ISO timestamp que el backend puede aceptar.
 */
export function formatOperationDateForRPC(dateStr: string): string | undefined {
  if (!dateStr) return undefined;
  // Usar mediodía para evitar TZ edge cases
  return new Date(dateStr + 'T12:00:00').toISOString();
}

/**
 * Hook que retorna el estado de validación de una fecha de operación.
 * Útil para deshabilitar botones de envío si la fecha es inválida.
 *
 * @param value Fecha a validar (YYYY-MM-DD)
 * @param storeId UUID de la tienda para validación per-store. Si se omite, usa global.
 */
export function useOperationDateValidation(
  value: string,
  storeId?: string | null,
  // MISIÓN FECHA OPERATIVA: tope superior opcional ('YYYY-MM-DD', hoy en Vender).
  maxAllowedDate?: string | null,
) {
  const { data: globalDateInfo } = useGlobalOperationDate(storeId);
  return useMemo(
    () => validateOperationDate(value, globalDateInfo?.minAllowedDate || null, maxAllowedDate || null),
    [value, globalDateInfo?.minAllowedDate, maxAllowedDate],
  );
}
