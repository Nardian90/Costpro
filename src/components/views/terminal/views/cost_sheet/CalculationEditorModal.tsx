'use client';

/**
 * CalculationEditorModal — «Editor de Cálculo» rediseñado (Misión Fichas de
 * Costo 2026-12-01, §6 PRIORIDAD MÁXIMA).
 *
 * Qué cambia respecto al modal anterior:
 *  • CONTEXTO DE CELDA: ficha activa, concepto de la fila, columna, celda
 *    objetivo, fórmula guardada y resultado actual — siempre visibles.
 *  • ÁREA DE EDICIÓN AMPLIA: textarea monoespaciada que crece con el contenido.
 *  • REFERENCIAS INTUITIVAS: panel de filas con búsqueda — un clic inserta
 *    ref('id') (o vh('id')) en el cursor, sin memorizar identificadores.
 *  • ACCESO A ANEXOS: panel de anexos con inserción de AnexoI / TotalAnexoI /
 *    SUM_ANEXO(...) / GET_ANEXO_DATO(...) con trazabilidad del dato de origen.
 *  • VISTA PREVIA INMEDIATA: evalúa el borrador con el MOTOR EXISTENTE
 *    (buildEngineFicha + calculateFicha) vía formula-preview — sin guardar.
 *  • IDENTIFICACIÓN DE ERRORES: errores de parseo y validaciones del motor
 *    para la fila, en lenguaje comprensible.
 *  • EDICIÓN SEGURA: borrador local; Cancelar/Esc restaura el original sin
 *    tocar el store; Guardar escribe EXCLUSIVAMENTE en la celda objetivo
 *    mediante el pipeline existente (onSave → useCellEditor).
 *
 * NO es un segundo sistema de cálculo: usa el motor, las reglas y la
 * persistencia que ya usa la ficha (computeCellUpdates compartido con el
 * guardado real).
 */

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Calculator,
  X,
  Search,
  Sigma,
  Table2,
  Layers,
  AlertCircle,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Lightbulb,
} from 'lucide-react';
import { cn, formatAccounting } from '@/lib/utils';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { FormulaBuilder } from './FormulaBuilder';
import { useCostSheetStore } from '@/store/cost-sheet-store';
import { previewCellFormula } from '@/lib/cost-engine/formula-preview';
import type { CellField } from '@/lib/cost-engine/cell-updates';
import { APP_DISPLAY_VERSION } from '@/config/app';
import type { CostSheetAnnex, CostSheetRow, CostSheetSection } from '@/types/cost-sheet';

// ── Types ──────────────────────────────────────────────────────────────

export interface CellTargetInfo {
  rowId: string;
  field: CellField;
  rowLabel: string;
  sectionLabel?: string;
  numbering?: string;
  columnName: string;
  currentFormula: string | null;
  currentValue: number;
  suggestions?: { label: string; value: string; description?: string }[];
}

interface CalculationEditorModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialValue: string;
  value: string;
  onValueChange: (v: string) => void;
  cell: CellTargetInfo | null;
  onSave: () => void;
  onCancel: () => void;
}

// ── Quick tokens ───────────────────────────────────────────────────────

const OPERATOR_TOKENS: { label: string; token: string; title: string }[] = [
  { label: '+', token: ' + ', title: 'Sumar' },
  { label: '−', token: ' - ', title: 'Restar' },
  { label: '×', token: ' * ', title: 'Multiplicar' },
  { label: '÷', token: ' / ', title: 'Dividir' },
  { label: '(', token: '(', title: 'Paréntesis de apertura' },
  { label: ')', token: ')', title: 'Paréntesis de cierre' },
];

const FUNCTION_TOKENS: { label: string; token: string; hint: string }[] = [
  { label: 'SUMA(', token: 'SUMA(', hint: 'Suma de valores o de hijos' },
  { label: 'PCT(', token: 'PCT(', hint: 'Porcentaje: PCT(valor, %)' },
  { label: 'ROUND2(', token: 'ROUND2(', hint: 'Redondeo a 2 decimales' },
  { label: 'hijos', token: 'hijos', hint: 'Filas hijas de esta fila' },
];

// ── Annex total helper (same value sources as the engine) ─────────────

function annexTotal(annex: CostSheetAnnex): number {
  return (annex.data || []).reduce((sum, row) => {
    const val = [row.total, row.amount, row.depreciation_cost, row.price_total, row.importe]
      .find(v => v !== undefined && v !== null);
    return sum + (parseFloat(String(val ?? 0)) || 0);
  }, 0);
}

// ── Flatten rows for the reference picker ─────────────────────────────

interface PickerRow { id: string; label: string; sectionLabel: string; hasChildren: boolean }

function flattenRows(sections: CostSheetSection[]): PickerRow[] {
  const out: PickerRow[] = [];
  const walk = (rows: CostSheetRow[], sectionLabel: string) => {
    rows.forEach(r => {
      out.push({ id: r.id, label: r.label || r.id, sectionLabel, hasChildren: !!r.children?.length });
      if (r.children?.length) walk(r.children, sectionLabel);
    });
  };
  sections.forEach(s => walk(s.rows || [], s.label || s.id));
  return out;
}

// ── Component ─────────────────────────────────────────────────────────

export const CalculationEditorModal: React.FC<CalculationEditorModalProps> = ({
  open,
  onOpenChange,
  initialValue,
  value,
  onValueChange,
  cell,
  onSave,
  onCancel,
}) => {
  const fichaName = useCostSheetStore(s => s.data?.header?.name) || 'Ficha sin nombre';
  const data = useCostSheetStore(s => s.data);

  const [mode, setMode] = useState<'formula' | 'builder'>('formula');
  const [sideTab, setSideTab] = useState<'rows' | 'annexes'>('rows');
  const [search, setSearch] = useState('');
  const [preview, setPreview] = useState<ReturnType<typeof previewCellFormula> | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const sections: CostSheetSection[] = data?.sections || [];
  const annexes: CostSheetAnnex[] = data?.annexes || [];

  // Reference picker list (searchable)
  const pickerRows = useMemo(() => {
    const flat = flattenRows(sections);
    if (!search.trim()) return flat;
    const q = search.trim().toLowerCase();
    return flat.filter(r => r.id.toLowerCase().includes(q) || r.label.toLowerCase().includes(q));
  }, [sections, search]);

  // ── Live preview with the REAL engine (debounced) ──
  useEffect(() => {
    if (!open || !cell) return;
    if (mode !== 'formula') return; // builder mode has no free-text to preview
    if (!data) return;
    setPreviewing(true);
    const handle = setTimeout(() => {
      const result = previewCellFormula(data, cell.rowId, cell.field, value, initialValue);
      setPreview(result);
      setPreviewing(false);
    }, 220);
    return () => clearTimeout(handle);
  }, [open, cell, value, initialValue, data, mode]);

  // ── Token insertion at cursor ──
  const insertToken = useCallback((token: string) => {
    const el = textareaRef.current;
    if (!el) {
      onValueChange(value + token);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    onValueChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  }, [value, onValueChange]);

  // ── Keyboard: Ctrl/Cmd+Enter → save, handled on the textarea ──
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      onSave();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      insertToken('  ');
    }
  };

  // ── Close semantics ──
  const handleClose = (nextOpen: boolean) => {
    if (nextOpen) { onOpenChange(true); return; }
    // Cerrar por Esc/click-afuera = Cancelar: restaurar el original.
    onValueChange(initialValue);
    onCancel();
    onOpenChange(false);
  };

  const handleSaveClick = () => {
    onSave();
    onOpenChange(false);
  };

  const handleRestore = () => {
    onValueChange(initialValue);
    textareaRef.current?.focus();
  };

  const previewResult = preview?.result ?? null;
  const hasError = !!preview?.parseError || preview?.rowErrors.some(e => e.type === 'CRITICAL');
  const previewErrors = useMemo(() => {
    if (!preview) return [];
    const errs: string[] = [];
    if (preview.parseError) errs.push(preview.parseError);
    preview.rowErrors
      .filter(e => e.type === 'CRITICAL' || e.type === 'WARNING')
      .slice(0, 3)
      .forEach(e => errs.push(e.message));
    return errs;
  }, [preview]);

  const columnName = cell?.columnName ?? '';
  const effectiveColumnName =
    columnName || (cell?.field === 'vh' ? 'VALOR HISTÓRICO' : 'TOTAL');

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        showCloseButton={false}
        aria-describedby="calc-editor-desc"
        className={cn(
          'w-[calc(100%-1rem)] sm:w-full sm:max-w-5xl h-[92vh] sm:h-[88vh] z-[200] p-0 overflow-hidden',
          'rounded-2xl border border-border shadow-2xl bg-background text-foreground',
          'flex flex-col'
        )}
      >
        {/* ── Header ─────────────────────────────────────────────────── */}
        <div className="px-4 sm:px-6 pt-5 pb-4 flex items-center justify-between gap-3 border-b border-border shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/30 flex items-center justify-center text-primary shrink-0">
              <Calculator className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-lg font-black uppercase tracking-tight truncate">
                Editor de Cálculo
              </DialogTitle>
              <DialogDescription id="calc-editor-desc" className="sr-only">
                Editor avanzado para configurar fórmulas y cálculos personalizados en la ficha de costo.
              </DialogDescription>
              <p className="text-[10px] font-black text-primary uppercase tracking-[0.25em] mt-0.5 opacity-90 truncate">
                {APP_DISPLAY_VERSION} · Motor de Costos Avanzado
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleClose(false)}
            className="w-9 h-9 rounded-full bg-muted flex items-center justify-center hover:bg-muted-foreground/10 transition-colors shrink-0"
            aria-label="Cerrar editor de cálculo"
          >
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>

        {/* ── Cell context strip (QUÉ celda estoy editando) ────────────── */}
        {cell && (
          <div className="px-4 sm:px-6 py-3 border-b border-border bg-muted/30 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-2 text-xs shrink-0">
            <div className="min-w-0">
              <span className="block text-[10px] font-black uppercase tracking-widest text-muted-foreground/70">Ficha activa</span>
              <span className="block font-black text-foreground truncate" title={fichaName}>{fichaName}</span>
            </div>
            <div className="min-w-0">
              <span className="block text-[10px] font-black uppercase tracking-widest text-muted-foreground/70">Concepto (fila)</span>
              <span className="block font-medium text-foreground truncate" title={cell.rowLabel}>
                <span className="font-mono text-primary/80">{cell.numbering || cell.rowId}</span>
                {' · '}{cell.rowLabel}
              </span>
            </div>
            <div className="min-w-0">
              <span className="block text-[10px] font-black uppercase tracking-widest text-muted-foreground/70">Columna</span>
              <span className="block font-black text-primary uppercase">{effectiveColumnName}</span>
            </div>
            <div className="min-w-0">
              <span className="block text-[10px] font-black uppercase tracking-widest text-muted-foreground/70">Valor actual</span>
              <span className="block font-mono font-black tabular-nums truncate">
                {formatAccounting(cell.currentValue)}
                {cell.currentFormula && (
                  <span className="ml-1 text-muted-foreground/70 font-normal" title={cell.currentFormula}>
                    ({cell.currentFormula})
                  </span>
                )}
              </span>
            </div>
          </div>
        )}

        {/* ── Body: editor + panels ──────────────────────────────────── */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left: formula editor */}
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            {/* Mode switch */}
            <div className="px-4 sm:px-6 pt-3 pb-1 flex items-center gap-2 border-b border-border/60 shrink-0">
              <button
                type="button"
                onClick={() => setMode('formula')}
                className={cn(
                  'px-3 py-1.5 rounded-full text-[11px] font-black uppercase tracking-widest transition-all',
                  mode === 'formula'
                    ? 'bg-primary text-primary-foreground shadow-md'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                )}
              >
                Fórmula
              </button>
              <button
                type="button"
                onClick={() => setMode('builder')}
                className={cn(
                  'px-3 py-1.5 rounded-full text-[11px] font-black uppercase tracking-widest transition-all',
                  mode === 'builder'
                    ? 'bg-primary text-primary-foreground shadow-md'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                )}
              >
                Constructor asistido
              </button>
              <div className="ml-auto flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={handleRestore}
                  className="h-8 px-2.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
                  title="Restablecer la fórmula original de esta celda"
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1" /> Restablecer
                </Button>
              </div>
            </div>

            {mode === 'formula' ? (
              <div className="flex-1 min-h-0 flex flex-col overflow-y-auto">
                {/* Operator/function toolbar */}
                <div className="px-4 sm:px-6 py-2 flex items-center gap-1 flex-wrap border-b border-border/40 shrink-0 bg-muted/20">
                  {OPERATOR_TOKENS.map(op => (
                    <button
                      key={op.label}
                      type="button"
                      onClick={() => insertToken(op.token)}
                      title={op.title}
                      className="w-8 h-8 rounded-lg bg-muted hover:bg-primary/15 text-foreground font-black text-sm flex items-center justify-center transition-colors"
                    >
                      {op.label}
                    </button>
                  ))}
                  <div className="w-px h-5 bg-border mx-1" aria-hidden="true" />
                  {FUNCTION_TOKENS.map(fn => (
                    <button
                      key={fn.label}
                      type="button"
                      onClick={() => insertToken(fn.token)}
                      title={fn.hint}
                      className="h-8 px-2.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary font-mono text-xs font-bold flex items-center justify-center transition-colors"
                    >
                      {fn.label}
                    </button>
                  ))}
                  {value.trim() && !value.trim().startsWith('=') && (
                    <Badge variant="outline" className="ml-1 text-[10px] border-warning/40 text-warning font-bold">
                      sin «=» inicial
                    </Badge>
                  )}
                </div>

                {/* Large formula area */}
                <div className="px-4 sm:px-6 py-3 shrink-0">
                  <label htmlFor="calc-formula-area" className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/70 flex items-center gap-1.5 mb-1.5">
                    <Sigma className="w-3 h-3" /> Fórmula de la celda
                  </label>
                  <textarea
                    id="calc-formula-area"
                    ref={textareaRef}
                    value={value}
                    onChange={e => onValueChange(e.target.value)}
                    onKeyDown={handleKeyDown}
                    autoFocus
                    spellCheck={false}
                    placeholder="Escribe con naturalidad:  =10+20   ·   =ref('1.1')*2   ·   =AnexoI*1.05   ·   =(10+20)*2"
                    className="w-full min-h-[160px] max-h-[38vh] p-4 font-mono text-sm leading-relaxed bg-muted/30 border border-border rounded-xl focus:ring-4 focus:ring-primary/10 focus:border-primary/50 outline-none resize-y transition-all text-foreground"
                    aria-label="Fórmula de la celda"
                  />
                  <p className="mt-1.5 text-[11px] text-muted-foreground/80 flex items-center gap-1.5">
                    <Lightbulb className="w-3 h-3 shrink-0" />
                    Selecciona filas y anexos en el panel derecho para insertar referencias. <span className="font-mono">Ctrl+Enter</span> guarda, <span className="font-mono">Esc</span> cancela sin cambios.
                  </p>
                </div>

                {/* Live preview */}
                <div className="px-4 sm:px-6 pb-4 mt-auto shrink-0">
                  <div className={cn(
                    'rounded-xl border p-3.5 space-y-2',
                    hasError ? 'border-destructive/30 bg-destructive/[0.04]' : 'border-primary/25 bg-primary/[0.05]'
                  )}>
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/70">
                        Vista previa (motor de cálculo real)
                      </span>
                      {previewing && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
                    </div>
                    <div className="flex items-baseline gap-3 flex-wrap">
                      {previewResult !== null && !hasError ? (
                        <span className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                          <span className="text-2xl font-black font-mono tabular-nums text-primary">
                            {formatAccounting(previewResult)}
                          </span>
                          {preview?.dirty && (
                            <Badge variant="outline" className="text-[10px] font-bold border-primary/30 text-primary">
                              borrador
                            </Badge>
                          )}
                        </span>
                      ) : hasError ? (
                        <span className="flex items-center gap-2 text-destructive font-bold text-sm">
                          <AlertCircle className="w-4 h-4 shrink-0" /> La fórmula contiene errores
                        </span>
                      ) : (
                        <span className="text-muted-foreground text-sm">Escribe una fórmula para ver el resultado…</span>
                      )}
                    </div>
                    {previewErrors.length > 0 && (
                      <ul className="space-y-1">
                        {previewErrors.map((err, i) => (
                          <li key={i} className="text-xs text-destructive/90 flex items-start gap-1.5">
                            <AlertCircle className="w-3 h-3 mt-0.5 shrink-0" />
                            <span className="min-w-0 break-words">{err}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              /* Builder mode (existing FormulaBuilder, preserved) */
              <div className="flex-1 min-h-0 overflow-y-auto">
                <FormulaBuilder
                  initialValue={value}
                  suggestions={cell?.suggestions || []}
                  onSave={(v) => onValueChange(v)}
                />
              </div>
            )}
          </div>

          {/* Right: reference & annex pickers */}
          <div className="w-full lg:w-[340px] xl:w-[380px] shrink-0 border-t lg:border-t-0 lg:border-l border-border bg-muted/20 flex flex-col min-h-0">
            {/* Side tabs */}
            <div className="flex items-center border-b border-border/60 shrink-0">
              <button
                type="button"
                onClick={() => setSideTab('rows')}
                className={cn(
                  'flex-1 min-h-[40px] px-3 flex items-center justify-center gap-1.5 text-[11px] font-black uppercase tracking-widest transition-colors',
                  sideTab === 'rows' ? 'text-primary border-b-2 border-primary bg-primary/5' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Table2 className="w-3.5 h-3.5" /> Filas
              </button>
              <button
                type="button"
                onClick={() => setSideTab('annexes')}
                className={cn(
                  'flex-1 min-h-[40px] px-3 flex items-center justify-center gap-1.5 text-[11px] font-black uppercase tracking-widest transition-colors',
                  sideTab === 'annexes' ? 'text-primary border-b-2 border-primary bg-primary/5' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Layers className="w-3.5 h-3.5" /> Anexos
              </button>
            </div>

            {sideTab === 'rows' ? (
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="p-2.5 border-b border-border/40 shrink-0">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground/60" />
                    <Input
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="Buscar fila o concepto…"
                      className="h-9 pl-8 text-xs bg-background"
                      aria-label="Buscar fila para insertar referencia"
                    />
                  </div>
                </div>
                <ScrollArea className="flex-1 min-h-0">
                  <div className="p-2 space-y-1">
                    {pickerRows.length === 0 && (
                      <p className="text-xs text-muted-foreground/70 p-3 text-center">Sin resultados.</p>
                    )}
                    {pickerRows.map(r => (
                      <div
                        key={r.id}
                        className="group flex items-center gap-1.5 rounded-lg hover:bg-primary/[0.06] transition-colors px-1.5 py-1"
                      >
                        <button
                          type="button"
                          onClick={() => insertToken(`ref('${r.id}')`)}
                          className="flex-1 min-w-0 text-left"
                          title={`Insertar referencia al total de «${r.label}»`}
                        >
                          <span className="block text-xs font-mono font-bold text-primary/90">{r.id}</span>
                          <span className="block text-[11px] text-foreground/85 truncate">{r.label}</span>
                          <span className="block text-[10px] text-muted-foreground/60 truncate">{r.sectionLabel}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => insertToken(`vh('${r.id}')`)}
                          className="h-7 px-2 rounded-md text-[10px] font-black uppercase tracking-wider bg-muted text-muted-foreground hover:bg-primary/15 hover:text-primary transition-colors shrink-0"
                          title={`Insertar Valor Histórico de «${r.label}»`}
                        >
                          vh
                        </button>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
                <p className="px-3 py-2 text-[10px] text-muted-foreground/70 border-t border-border/40 shrink-0">
                  Clic en una fila → inserta <span className="font-mono">ref('id')</span> en el cursor.
                </p>
              </div>
            ) : (
              <ScrollArea className="flex-1 min-h-0">
                <div className="p-2.5 space-y-2">
                  {annexes.length === 0 && (
                    <p className="text-xs text-muted-foreground/70 p-3 text-center">Esta ficha no tiene anexos.</p>
                  )}
                  {annexes.map(a => (
                    <div key={a.id} className="rounded-xl border border-border/60 bg-background overflow-hidden">
                      <div className="px-3 py-2 bg-muted/40 border-b border-border/40">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black uppercase tracking-wide truncate">Anexo {a.id} · {a.title}</span>
                          <span className="font-mono text-[11px] font-bold text-primary tabular-nums shrink-0">
                            {formatAccounting(annexTotal(a))}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-1 flex-wrap">
                          <button
                            type="button"
                            onClick={() => insertToken(`TotalAnexo${a.id}`)}
                            className="h-6 px-2 rounded-md text-[10px] font-mono font-bold bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                            title={`Insertar TOTAL del Anexo ${a.id}`}
                          >
                            TotalAnexo{a.id}
                          </button>
                          <button
                            type="button"
                            onClick={() => insertToken(`Anexo${a.id}`)}
                            className="h-6 px-2 rounded-md text-[10px] font-mono font-bold bg-muted text-muted-foreground hover:bg-primary/15 hover:text-primary transition-colors"
                            title={`Insertar suma por prefijo de clasificación del Anexo ${a.id}`}
                          >
                            Anexo{a.id}
                          </button>
                          {(a.data || []).slice(0, 6).map((row, idx) => {
                            const cls = String(row.classification || '').split(' - ')[0];
                            if (!cls) return null;
                            return (
                              <button
                                key={`${a.id}-${cls}-${idx}`}
                                type="button"
                                onClick={() => insertToken(`SUM_ANEXO('${a.id}','${cls}')`)}
                                className="h-6 px-2 rounded-md text-[10px] font-mono bg-muted/60 text-muted-foreground hover:bg-primary/15 hover:text-primary transition-colors"
                                title={`Insertar SUM_ANEXO('${a.id}','${cls}') — ${String(row.description || row.label || cls)}`}
                              >
                                {cls}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ))}
                  <p className="px-1 py-1 text-[10px] text-muted-foreground/70">
                    <span className="font-mono">TotalAnexoI</span> = total del anexo ·
                    <span className="font-mono"> AnexoI</span> = suma por clasificación ·
                    <span className="font-mono"> SUM_ANEXO(...)</span> = fila concreta.
                  </p>
                </div>
              </ScrollArea>
            )}
          </div>
        </div>

        {/* ── Footer ──────────────────────────────────────────────────── */}
        <div className="px-4 sm:px-6 py-4 bg-muted/20 border-t border-border flex items-center justify-between gap-3 shrink-0">
          <p className="hidden sm:block text-[11px] text-muted-foreground/80">
            Guardar escribe únicamente en la celda
            {cell && <span className="font-mono font-bold text-foreground/80"> {cell.numbering || cell.rowId} · {effectiveColumnName} </span>}
            y recalcula sus dependencias.
          </p>
          <div className="flex items-center gap-2.5 ml-auto">
            <Button
              variant="outline"
              type="button"
              onClick={() => handleClose(false)}
              className="h-11 px-5 text-[11px] font-black uppercase tracking-[0.2em] rounded-xl"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={handleSaveClick}
              className="h-11 px-8 text-[11px] font-black uppercase tracking-[0.2em] rounded-xl bg-primary text-primary-foreground shadow-lg"
              title="Guardar (Ctrl+Enter)"
            >
              Guardar Cambios
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default CalculationEditorModal;
