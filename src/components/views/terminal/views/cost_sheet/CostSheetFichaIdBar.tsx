'use client';

/**
 * CostSheetFichaIdBar — MISIÓN FICHAS DE COSTO 2026-12-01, §2:
 * «Cuando esté trabajando en una ficha, necesito saber claramente cuál tengo
 * abierta… debe aparecer su nombre en un lugar visible y permanente dentro
 * del espacio de trabajo… similar a identificar el libro activo en Excel.»
 *
 * Barra siempre visible dentro del espacio Experto (se mantiene al navegar
 * entre Datos Generales / Estructura de costo / Anexos). Muestra:
 *  • Nombre comercial de la ficha (header.name) + código (header.code).
 *  • Estado de persistencia real en Supabase (persistedDocId):
 *    «Guardada en la nube» vs «Sin guardar en la nube» — honesto, distinto
 *    del autosave local.
 *  • Última salva local (autosave) como pista de frescura.
 *
 * Solo lectura: no duplica acciones de Guardar (esas viven en la barra de
 * contexto de ficha del CostSheetModuleNav, mandato C2 §15-§18).
 */

import React from 'react';
import { BookOpen, CloudCheck, CloudOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCostSheetStore } from '@/store/cost-sheet-store';

export function CostSheetFichaIdBar({ className }: { className?: string }) {
  const name = useCostSheetStore(s => s.data?.header?.name) || 'Ficha sin nombre';
  const code = useCostSheetStore(s => s.data?.header?.code);
  const persistedDocId = useCostSheetStore(s => s.persistedDocId);

  return (
    <div
      className={cn(
        'flex items-center gap-2.5 px-3 sm:px-4 min-h-[44px] rounded-t-xl border border-border border-b-0 bg-primary/[0.04]',
        className
      )}
      aria-label="Ficha activa"
    >
      <BookOpen className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
      <span className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/70 shrink-0 hidden sm:inline">
        Ficha activa
      </span>
      <span
        className="text-sm font-black text-foreground truncate"
        title={name}
        data-testid="ficha-activa-nombre"
      >
        {name}
      </span>
      {code && (
        <span className="text-xs font-mono text-muted-foreground/80 shrink-0" title={`Código: ${code}`}>
          #{code}
        </span>
      )}
      <span className="ml-auto flex items-center gap-1.5 shrink-0">
        {persistedDocId ? (
          <span
            className="flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-success/90 bg-success/10 border border-success/25 px-2 py-0.5 rounded-full"
            title="Esta ficha está persistida en tu librería (Supabase / cost_sheets)"
          >
            <CloudCheck className="w-3 h-3" aria-hidden="true" />
            <span className="hidden sm:inline">Guardada en la nube</span>
          </span>
        ) : (
          <span
            className="flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-warning bg-warning/10 border border-warning/25 px-2 py-0.5 rounded-full"
            title="Esta ficha aún no se ha guardado en Supabase — usa «Guardar Ficha» en la barra superior"
          >
            <CloudOff className="w-3 h-3" aria-hidden="true" />
            <span className="hidden sm:inline">Sin guardar en la nube</span>
          </span>
        )}
      </span>
    </div>
  );
}

export default CostSheetFichaIdBar;
