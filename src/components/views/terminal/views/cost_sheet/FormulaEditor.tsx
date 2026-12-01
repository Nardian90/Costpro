'use client';

/**
 * FormulaEditor — editor rápido INLINE de una celda (VH / Total).
 *
 * FP-FORMULA-001 / Misión Fichas de Costo 2026-12-01 (§6):
 *  • El modal «Editor de Cálculo» se rediseñó por completo en
 *    CalculationEditorModal (contexto de celda, área amplia, referencias
 *    clic-to-insert, anexos, vista previa con el motor real, errores
 *    comprensibles, edición segura). Este componente mantiene el input
 *    compacto para edición rápida y delega el trabajo avanzado al modal.
 *  • Conserva su integración funcional: mismo onSave/onCancel y el mismo
 *    pipeline de guardado (useCellEditor) — sin segundo sistema.
 */

import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Calculator,
  HelpCircle,
  Info,
  Check,
  X as XIcon,
  Maximize2,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CalculationEditorModal, type CellTargetInfo } from './CalculationEditorModal';
import { RESERVED_FORMULA_NAMES } from '@/lib/cost-engine/formula-utils';

interface FormulaEditorProps {
  initialValue: string;
  onSave: (value: string) => void;
  onCancel: () => void;
  className?: string;
  suggestions?: { label: string; value: string; description?: string }[];
  onPendingChange?: (value: string | null) => void;
  /** Contexto de la celda objetivo para el Editor de Cálculo (§6 de la misión). */
  cell?: CellTargetInfo | null;
}

export const FormulaEditor: React.FC<FormulaEditorProps> = ({
  initialValue,
  onSave,
  onCancel,
  className,
  suggestions = [],
  onPendingChange,
  cell,
}) => {
  const [value, setValue] = useState(initialValue);
  const [isFocused, setIsFocused] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const isSavingRef = useRef(false);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  // Auto-focus input on mount
  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  const handleSave = (val: string) => {
    if (isSavingRef.current) return;
    isSavingRef.current = true;
    onPendingChange?.(null);
    onSave(val);
    setIsFocused(false);
    setTimeout(() => { isSavingRef.current = false; }, 300);
  };

  const handleCancel = () => {
    if (isSavingRef.current) return;
    isSavingRef.current = true;
    onPendingChange?.(null);
    onCancel();
    setTimeout(() => { isSavingRef.current = false; }, 300);
  };

  const modalOpeningRef = useRef(false);

  const handleBlur = () => {
    // Delay to allow mouse clicks on buttons to register and to avoid
    // racing with the save lock timeout (300ms). Must be > 300ms so that
    // a save-triggered blur always sees isSavingRef as true and bails out.
    setTimeout(() => {
      // If the modal is open (or opening), do NOT cancel — the user is
      // working in the Editor de Cálculo.
      if (modalOpeningRef.current) {
        modalOpeningRef.current = false;
        return;
      }
      if (isModalOpen) return;
      if (isSavingRef.current) return;
      // Auto-save if value changed from initial
      if (value.trim() !== initialValue.trim()) {
        handleSave(value);
      } else {
        // Value unchanged — just close without saving
        setIsFocused(false);
        onPendingChange?.(null);
        onCancel();
      }
    }, 400);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSave(value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      handleCancel();
    }
  };

  const handleValueChange = (newValue: string) => {
    setValue(newValue);
    onPendingChange?.(newValue);
  };

  const isFormula = value.startsWith('=');

  // C15: Detect bare reserved identifiers in the formula that could conflict
  const reservedWarning = useMemo(() => {
    if (!isFormula || !value) return null;
    // Strip leading '=' and extract word-boundary tokens
    const stripped = value.replace(/^=\s*/, '');
    // Match bare word tokens that are not inside ref('...') or vh('...')
    const tokens = stripped.match(/\b([a-zA-Z_]\w*)\b/g) || [];
    // Filter to only those NOT inside quotes (approximate: skip tokens preceded by '(' and followed by ')')
    for (const token of tokens) {
      if (RESERVED_FORMULA_NAMES.has(token)) {
        return `"${token}" es una función o constante reservada del motor.`;
      }
    }
    // Check for single-char identifiers (not inside function calls)
    const bareSingles = stripped.match(/(?<![a-zA-Z_'"])\b([a-zA-Z])\b(?![a-zA-Z_'")\w])/g) || [];
    if (bareSingles.length > 0) {
      return `Identificador de 1 carácter detectado: "${bareSingles[0]}". Use ref('id') explícito para evitar conflictos.`;
    }
    return null;
  }, [value, isFormula]);

  return (
    <div
      className="relative group/formula"
      /* FP-UX-002: los clicks de los controles del editor (✓/✗/modal) NO deben
         burbujear a la celda contenedora: el onClick del <td> re-abriría el
         editor justo después de guardar/cancelar (última escritura gana).
         Los portales burbujean por el árbol de REACT — por eso esto cubre
         también los botones del Editor de Cálculo. */
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <motion.div
        layout
        className={cn(
          "flex items-center gap-0.5 p-0.5 rounded-lg border transition-all min-h-[34px]",
          isFocused ? "border-primary bg-primary/5 ring-1 ring-primary/20" : "border-border bg-muted/30",
          className
        )}
      >
        <div className="flex-1 flex items-center gap-1 pl-1.5 min-w-0">
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); modalOpeningRef.current = true; setIsModalOpen(true); }}
            className="p-1 hover:bg-primary/20 rounded-lg transition-colors shrink-0"
            title="Abrir Editor de Cálculo"
            aria-label="Abrir Editor de Cálculo para esta celda"
          >
            <Calculator className={cn("w-3.5 h-3.5", isFormula ? "text-primary" : "text-muted-foreground")} />
          </button>
          <input
            ref={inputRef}
            type="text"
            className="flex-1 bg-transparent border-none outline-none text-xs font-mono py-1 min-w-0"
            value={value}
            onChange={(e) => handleValueChange(e.target.value)}
            onFocus={() => setIsFocused(true)}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            placeholder="f(x) = ..."
            aria-label="Código de fórmula"
          />
        </div>

        {/* C15: Inline warning for reserved name conflicts */}
        {reservedWarning && (
          <div className="absolute -bottom-6 left-2 right-2 z-10 text-xs text-warning dark:text-amber-400 font-medium truncate animate-in fade-in slide-in-from-top-1 duration-200" title={reservedWarning}>
            ⚠ {reservedWarning}
          </div>
        )}

        {isFocused && (
          <div className="flex items-center justify-end gap-0.5 pr-0.5 pb-0.5 sm:pb-0 animate-in fade-in slide-in-from-right-2 duration-200 shrink-0">
             <Popover>
                <PopoverTrigger asChild>
                  <button type="button" className="p-1 hover:bg-primary/20 text-primary rounded" title="Ayuda">
                    <HelpCircle className="w-3 h-3.5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" className="w-64 p-3 z-[250]">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 border-b pb-2">
                      <Info className="w-4 h-4 text-primary" />
                      <h4 className="font-bold text-sm">Ayuda de Fórmulas</h4>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Ejemplos Comunes</p>
                      <div className="space-y-1 text-xs font-mono bg-muted p-2 rounded">
                        <p className="text-primary">=10+20 <span className="text-xs text-muted-foreground opacity-70 ml-1">{'//'} aritmética exacta</span></p>
                        <p className="text-primary">= SUMA(hijos) <span className="text-xs text-muted-foreground opacity-70 ml-1">{'//'} Suma todos los sub-elementos</span></p>
                        <p className="text-primary">= ref('1.1') + ref('2.1')</p>
                        <p className="text-primary">= PCT(ref('12'), 10) <span className="text-xs text-muted-foreground opacity-70 ml-1">{'//'} 10% del total de sección 12</span></p>
                        <p className="text-primary">= ref('12') / cantidad</p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Funciones y Variables</p>
                      <ul className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs">
                        <li><span className="font-bold">SUMA</span>(a, b...)</li>
                        <li><span className="font-bold">hijos</span> <span className="text-xs opacity-60">(Sub-filas)</span></li>
                        <li><span className="font-bold">PCT</span>(valor, %)</li>
                        <li><span className="font-bold">ROUND2</span>(valor)</li>
                        <li><span className="font-bold">cantidad</span></li>
                        <li><span className="font-bold">ref</span>('ID')</li>
                      </ul>
                    </div>
                  </div>
                </PopoverContent>
             </Popover>

             <button type="button"
               onMouseDown={(e) => { e.preventDefault(); modalOpeningRef.current = true; setIsModalOpen(true); }}
               className="p-1 hover:bg-primary/20 text-primary rounded"
               title="Editor de Cálculo"
               aria-label="Abrir Editor de Cálculo (vista previa, referencias y anexos)"
             >
                <Maximize2 className="w-3 h-3.5" />
             </button>

             <button type="button"
               onMouseDown={(e) => { e.preventDefault(); handleSave(value); }}
               className="p-1 hover:bg-success/20 text-success rounded"
               title="Guardar (Enter)"
             >
                <Check className="w-3 h-3.5" />
             </button>

             <button type="button"
               onMouseDown={(e) => { e.preventDefault(); handleCancel(); }}
               className="p-1 hover:bg-destructive/20 text-destructive rounded"
               title="Cancelar (Esc)"
             >
                <XIcon className="w-3 h-3.5" />
             </button>
          </div>
        )}
      </motion.div>

      {/* Editor de Cálculo — modal rediseñado (§6 de la misión) */}
      <CalculationEditorModal
        open={isModalOpen}
        onOpenChange={setIsModalOpen}
        initialValue={initialValue}
        value={value}
        onValueChange={handleValueChange}
        cell={cell ?? null}
        onSave={() => handleSave(value)}
        onCancel={() => { onPendingChange?.(null); onCancel(); }}
      />
    </div>
  );
};
