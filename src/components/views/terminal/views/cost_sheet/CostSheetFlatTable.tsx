'use client';

/**
 * CostSheetFlatTable — «Estructura de costo» en modo hoja (aspecto Excel).
 *
 * MISIÓN FICHAS DE COSTO 2026-12-01 — §3B (comportamiento tipo Excel):
 *  • Redimensionado de columnas por arrastre (ancho independiente por
 *    columna, persistido en localStorage — se conserva entre sesiones).
 *  • Selección de celda clara y visible (anillo de selección) + rango con
 *    Shift+flechas.
 *  • Navegación por teclado: flechas, Tab/Shift+Tab, Enter (editar/mover),
 *    Escape (limpiar selección), F2 (editar).
 *  • Copiar/pegar: Ctrl+C copia la selección como TSV; Ctrl+V pega un
 *    bloque TSV rellenando hacia abajo las celdas editables ( edición
 *    múltiple de celdas) usando el MISMO pipeline de guardado
 *    (useCellEditor → store) — no un mecanismo aparte.
 *  • Diferenciación editable vs calculado: No. es fijo, Concepto/UM/VH/Total
 *    editables (clic = seleccionar, doble clic/Enter = editar).
 *
 * La identidad visual de la tabla (jerarquía, colores de sección, columna
 * TOTAL destacada) se conserva — se consolida el COMPORTAMIENTO, no la estética.
 */

import React, { useState, useRef, useMemo, useEffect, useCallback, memo } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@/components/ui/tooltip';
import {
  ChevronRight,
  ChevronLeft,
  CornerDownRight,
  AlertTriangle,
  Sparkles,
  FunctionSquare,
  Wand2,
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
  XCircle,
  Settings2,
  HelpCircle,
  ExternalLink,
  ShieldAlert,
  Info,
  MousePointerClick,
  Keyboard,
  MoveHorizontal,
  MoreVertical,
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn, formatAccounting } from '@/lib/utils';
import { FormulaEditor } from './FormulaEditor';
import { toast } from 'sonner';
import { CostSheetSectionActionsPanel } from './CostSheetSectionActionsPanel';
import { exportSectionToExcel } from '@/services/excel-service';
import { useCostSheetStore } from '@/store/cost-sheet-store';
import { useUIStore } from '@/store';
import type {
  CostSheetSection,
  CostSheetRow,
  CostSheetAnnex,
  CalculatedRowValue
} from '@/types/cost-sheet';
import { useCellEditor, useFormulaSuggestions, getRowDiagnostics } from '@/hooks/logic/useCellEditor';
import type { CostSheetFlatTableProps, StorePath } from './cost-sheet-view-shared';
import { handleImportSectionExcel } from './cost-sheet-view-shared';
import { useTranslations } from 'next-intl';

// ── Column model (selection / keyboard / resize) ─────────────────────

export const FC_COLUMNS = ['no', 'label', 'um', 'vh', 'total'] as const;
export type FcColId = typeof FC_COLUMNS[number];
const COL_INDEX: Record<FcColId, number> = { no: 0, label: 1, um: 2, vh: 3, total: 4 };
/** Columns whose value can be written by the user (paste/edit). */
const EDITABLE_FIELDS: Partial<Record<FcColId, 'label' | 'um' | 'vh' | 'total'>> = {
  label: 'label', um: 'um', vh: 'vh', total: 'total',
};

const WIDTHS_KEY = 'costpro-fc-col-widths-v1';
const DEFAULT_WIDTHS: Record<'no' | 'um' | 'vh' | 'total', number> = { no: 55, um: 65, vh: 120, total: 130 };
const MIN_WIDTHS: Record<'no' | 'um' | 'vh' | 'total', number> = { no: 36, um: 40, vh: 70, total: 70 };
const MAX_WIDTHS: Record<'no' | 'um' | 'vh' | 'total', number> = { no: 90, um: 200, vh: 340, total: 340 };

/**
 * Responsive-expert-table-001: piso de la columna CONCEPTO. Debe coincidir con
 * el min-w-[180px] de las celdas. En table-fixed el min-width de las celdas es
 * ignorado por el navegador cuando el ancho del contenedor no alcanza (el
 * colgroup sin ancho explícito aplasta la columna auto a 0px — defecto medido
 * <640px), por lo que el ancho se declara explícitamente en el <col>.
 */
const LABEL_MIN_WIDTH = 180;

/**
 * Responsive-expert-table-001: sobrecarga del algoritmo de distribución de
 * max-content para la columna acotada (padding px-1.5/px-2 de th/td + borde).
 * Se descuenta al calcular el ancho objetivo de CONCEPTO para que, donde hay
 * espacio disponible (≥1024px), la tabla quepe exacta sin scroll residual.
 * Calibrado empíricamente con el barrido AFTER (ver worklog).
 */
const LABEL_DISTRIB_ALLOWANCE = 24;

// ── Types ─────────────────────────────────────────────────────────────

type CalculatedValues = Record<string, CalculatedRowValue>;

interface FlatRow {
  row: CostSheetRow;
  sectionIndex: number;
  rowIndexInSection: number;
  globalIndex: number;
  level: number;
  numbering: string;
  sectionLabel: string;
  sectionId: string;
  fullPath: (string | number)[];
  isSectionHeader: false;
  parentRowId?: string;
}

interface SectionDivider {
  isSectionHeader: true;
  label: string;
  sectionIndex: number;
  sectionId: string;
  rowCount: number;
}

type FlatItem = FlatRow | SectionDivider;

interface CellSel { r: number; c: number }

// ── Helpers ───────────────────────────────────────────────────────────

// PARITY-REMEDIATION-001: al ejecutarse una acción del menú táctil, Radix
// cierra el menú ANTES de que el navegador sintetice el click del tap; ese
// click fantasma cae sobre la celda que quedó bajo el ítem y —si esa celda ya
// estaba seleccionada— abre su edición (y si no, la selecciona), una celda
// ajena a la acción elegida. Se suprime la selección por clic durante una
// ventana corta tras cada acción del menú. No afecta teclado, doble clic ni
// el overlay de escritorio (que no pasa por el menú).
let suppressCellClickUntil = 0;
const suppressGhostClickAfterMenuAction = () => { suppressCellClickUntil = Date.now() + 400; };

/** Build flat list of rows with section dividers */
function buildFlatList(sections: CostSheetSection[]): FlatItem[] {
    const items: FlatItem[] = [];
    let globalIdx = 0;

    sections.forEach((section, sIdx) => {
    const rows = section.rows || [];
    if (rows.length === 0) return;

    // Section divider
    items.push({
        isSectionHeader: true,
        label: section.label || `Sección ${section.id}`,
        sectionIndex: sIdx,
        sectionId: section.id,
        rowCount: rows.length
    });

    // Rows
    const addRows = (rows: CostSheetRow[], level: number, parentNumbering: string, basePath: (string | number)[], parentRowId?: string) => {
      rows.forEach((row, rIdx) => {
        globalIdx++;
        const numbering = parentNumbering
          ? `${parentNumbering}.${rIdx + 1}`
          : `${sIdx + 1}.${rIdx + 1}`;

        items.push({
          row,
          sectionIndex: sIdx,
          rowIndexInSection: rIdx,
          globalIndex: globalIdx,
          level,
          numbering,
          sectionLabel: section.label || '',
          sectionId: section.id,
          fullPath: [...basePath, rIdx],
          isSectionHeader: false,
          parentRowId: parentRowId
        });

        if (row.children && row.children.length > 0) {
          addRows(row.children, level + 1, numbering, [...basePath, rIdx, 'children'], row.id);
        }
      });
    };

    addRows(rows, 0, '', ['sections', sIdx, 'rows']);
    });

    return items;
}

// ── Technical Tooltip ────────────────────────────────────────────────

const TTip = ({ term, description, children }: { term: string; description: string; children: React.ReactNode }) => (
  <TooltipProvider delayDuration={600}>
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="cursor-help flex items-center gap-0.5 justify-center">{children}</div>
      </TooltipTrigger>
      <TooltipContent className="max-w-[220px] p-2.5 rounded-xl border-border bg-popover shadow-xl z-50">
        <p className="font-black uppercase tracking-widest text-xs border-b border-border/50 pb-1.5 mb-1.5 text-primary">{term}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
);

// ── Section Divider Row ──────────────────────────────────────────────

const SectionDividerRow: React.FC<{
  divider: SectionDivider;
  isCollapsed: boolean;
  onToggle: () => void;
  sectionColorIdx: number;
  section?: CostSheetSection;
  calculatedValues?: CalculatedValues;
  onOpenActions?: () => void;
}> = ({ divider, isCollapsed, onToggle, sectionColorIdx, section, calculatedValues, onOpenActions }) => {
  const bgColors = [
    'bg-primary/5',
    'bg-violet-500/5',
    'bg-warning/5',
    'bg-success/5',
    'bg-rose-500/5',
    'bg-cyan-500/5',
  ];
  const borderColors = [
    'border-l-primary/40',
    'border-l-violet-500/40',
    'border-l-warning/40',
    'border-l-success/40',
    'border-l-rose-500/40',
    'border-l-cyan-500/40',
  ];

  // Compute active items and % of total costs
  let activeItems = 0;
  let sectionTotal = 0;
  let totalCosts = 0; // Section 12.1
  let helpText: string | undefined;

  if (section && calculatedValues) {
    const countActive = (rows: CostSheetRow[]) => {
      rows.forEach(r => {
        const hasData = (r.valorHistorico && r.valorHistorico > 0) || r.totalFormula || r.formula || r.vhFormula;
        if (hasData && !r.children?.length) activeItems++;
        if (r.children?.length) countActive(r.children);
      });
    };
    countActive(section.rows || []);

    // Get section total and helpText from first root row
    const rootRow = section.rows?.[0];
    if (rootRow) {
      sectionTotal = calculatedValues[rootRow.id]?.total ?? 0;
      helpText = rootRow.helpText || undefined;
    }

    // Get total costs (section 12.1 = row id "12.1")
    totalCosts = calculatedValues['12.1']?.total ?? 0;
  }

  const pctTotal = totalCosts > 0 && sectionTotal > 0
    ? ((sectionTotal / totalCosts) * 100).toFixed(1)
    : null;

  return (
    <TableRow className={cn(
      "h-8 border-y border-border/30 group hover:bg-primary/5 transition-colors cursor-pointer",
      bgColors[sectionColorIdx % bgColors.length]
    )} onClick={onToggle}>
      <TableCell colSpan={5} className="px-3 py-1">
        <div className="flex items-center gap-2">
          <ChevronRight className={cn(
            "w-3.5 h-3.5 text-muted-foreground transition-transform duration-200",
            !isCollapsed && "rotate-90"
          )} />
          <div className={cn("w-0.5 h-4 rounded-full border-l-2", borderColors[sectionColorIdx % borderColors.length])} />
          <span className="text-xs font-black uppercase tracking-[0.15em] text-foreground">
            {divider.label}
          </span>
          <span className="text-xs text-muted-foreground/70 font-mono ml-1">
            ({divider.rowCount} conceptos
            {activeItems > 0 && <span className="text-foreground/70"> · {activeItems} activos</span>})
          </span>
          {pctTotal !== null && (
            <div className="flex items-center gap-1.5 ml-1">
              <div className="w-12 h-1 rounded-full bg-muted/40 overflow-hidden">
                <div
                  className={cn(
                    "h-full rounded-full transition-all duration-500",
                    parseFloat(pctTotal) > 20
                      ? "bg-primary/60"
                      : "bg-muted-foreground/40"
                  )}
                  style={{ width: `${Math.min(parseFloat(pctTotal), 100)}%` }}
                />
              </div>
              <span className={cn(
                "text-xs font-mono px-1.5 py-0 rounded-full",
                parseFloat(pctTotal) > 20
                  ? "bg-primary/10 text-primary font-bold"
                  : "bg-muted/50 text-muted-foreground/70"
              )}>
                {pctTotal}%
              </span>
            </div>
          )}
          {helpText && (
            <TTip term="Ayuda de sección" description={helpText}>
              <HelpCircle className="w-3 h-3 text-primary/70 ml-1 shrink-0 cursor-help" />
            </TTip>
          )}
          <Settings2 className="w-3 h-3 text-muted-foreground/70 ml-auto opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer hover:text-primary" onClick={(e) => { e.stopPropagation(); onOpenActions?.(); }} />
        </div>
      </TableCell>
    </TableRow>
  );
};

// ── Data Row ─────────────────────────────────────────────────────────

interface RowHealthStatus {
  criticals: number;
  warnings: number;
  infos: number;
  highestSeverity: 'CRITICAL' | 'WARNING' | 'INFO' | 'OK';
}

interface DataRowProps {
  item: FlatRow;
  calculatedValues: CalculatedValues;
  annexes: CostSheetAnnex[];
  suggestions: { label: string; value: string; description?: string }[];
  allSections: CostSheetSection[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onNavigateToAnnex?: (annexId: string) => void;
  rowHealth?: RowHealthStatus;
  /** §3B: cols [c0,c1] seleccionadas en esta fila (rango visible). */
  selRange?: [number, number] | null;
  /** §3B: columna activa de la selección cuando esta fila es la fila activa. */
  activeCol?: number | null;
  /** §3B: notifica al contenedor que el usuario seleccionó la celda (col). */
  onCellSelect?: (col: number) => void;
  /** §3B: solicitud one-shot de iniciar edición en un campo. */
  editRequest?: 'label' | 'um' | 'vh' | 'total' | null;
  /** §3B: ancho fijo de las columnas redimensionables (+ ancho objetivo de CONCEPTO). */
  colWidths: { no: number; label: number; um: number; vh: number; total: number };
}

// ── Row Health Indicator (ISA 540 §35: Risk Status per Item) ──

const RowHealthIndicator: React.FC<{ health: RowHealthStatus; rowId: string }> = ({ health, rowId }) => {
  const setActiveCostSection = useUIStore(state => state.setActiveCostSection);
  const setPendingAuditFilter = useUIStore(state => state.setPendingAuditFilter);

  if (health.highestSeverity === 'OK') return null;

  const config = {
    CRITICAL: { icon: ShieldAlert, color: 'text-destructive', bg: 'bg-destructive10', label: 'Con errores críticos' },
    WARNING: { icon: AlertTriangle, color: 'text-warning', bg: 'bg-warning/10', label: 'Con advertencias' },
    INFO: { icon: Info, color: 'text-muted-foreground/70', bg: 'bg-muted/50', label: 'Informativo' },
  }[health.highestSeverity];

  const IconComp = config.icon;
  const totalCount = health.criticals + health.warnings + health.infos;

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setPendingAuditFilter({ rowId, severity: health.highestSeverity as 'CRITICAL' | 'WARNING' | 'INFO' });
    setActiveCostSection('audit');
  };

  return (
    <TTip
      term={`Fila ${rowId}: ${config.label}`}
      description={
        health.criticals > 0 ? `${health.criticals} error${health.criticals > 1 ? 'es' : ''} crítico${health.criticals > 1 ? 's' : ''}` + (health.warnings > 0 ? `, ${health.warnings} advertencia${health.warnings > 1 ? 's' : ''}` : '') + (health.infos > 0 ? `, ${health.infos} info` : '') :
        health.warnings > 0 ? `${health.warnings} advertencia${health.warnings > 1 ? 's' : ''}` + (health.infos > 0 ? `, ${health.infos} info` : '') :
        `${health.infos} mensaje${health.infos > 1 ? 's' : ''} informativo${health.infos > 1 ? 's' : ''}`
      }
    >
      <button
        type="button"
        onClick={handleClick}
        className={cn(
          'relative flex items-center justify-center shrink-0 cursor-pointer',
          'min-h-[24px] min-w-[24px] rounded-full transition-all',
          'hover:scale-125 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
          config.bg
        )}
        aria-label={`Ver auditoría de fila ${rowId}: ${config.label}`}
      >
        <IconComp className={cn('w-3 h-3', config.color)} />
        {totalCount > 1 && (
          <span className={cn(
            'absolute -top-1 -right-1.5 min-w-[10px] h-[10px] rounded-full flex items-center justify-center',
            'text-xs font-black leading-none px-0.5 pointer-events-none',
            health.highestSeverity === 'CRITICAL' ? 'bg-destructive text-destructive-foreground' :
            health.highestSeverity === 'WARNING' ? 'bg-warning text-white' :
            'bg-muted-foreground text-muted-foreground'
          )}>
            {totalCount}
          </span>
        )}
      </button>
    </TTip>
  );
};

const DataRow: React.FC<DataRowProps> = memo(({ item, calculatedValues, annexes, suggestions, allSections, isExpanded, onToggleExpand, onNavigateToAnnex, rowHealth, selRange, activeCol, onCellSelect, editRequest, colWidths }) => {
  const { row, level, numbering, sectionIndex, rowIndexInSection, globalIndex, sectionId } = item;
  const [isEditingTotal, setIsEditingTotal] = useState(false);
  const [isEditingVH, setIsEditingVH] = useState(false);
  const [isEditingLabel, setIsEditingLabel] = useState(false);
  const [isEditingUM, setIsEditingUM] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(false);

  const updateValue = useCostSheetStore(state => state.updateValue);
  const addMainRow = useCostSheetStore(state => state.addMainRow);
  const removeMainRow = useCostSheetStore(state => state.removeMainRow);
  const reorderMainRow = useCostSheetStore(state => state.reorderMainRow);
  const { setField, saveVH, saveTotal, applySuggested } = useCellEditor();

  const path = item.fullPath;
  const hasChildren = row.children && row.children.length > 0;
  const { isRowPercent, isResult, safeCalculated, criticalErrors, warningErrors, hasEngineWarnings } = getRowDiagnostics(row, calculatedValues?.[row.id] ?? null);

  // §3B: one-shot edit request from keyboard navigation
  useEffect(() => {
    if (!editRequest) return;
    if (editRequest === 'total' && !hasChildren) setIsEditingTotal(true);
    else if (editRequest === 'vh' && !hasChildren) setIsEditingVH(true);
    else if (editRequest === 'label') setIsEditingLabel(true);
    else if (editRequest === 'um') setIsEditingUM(true);
  }, [editRequest, hasChildren]);

  // Merge row health: combine engine diagnostics with deep validation errors
  const mergedHealth: RowHealthStatus = useMemo(() => {
    const dCrits = criticalErrors.length;
    const dWarns = warningErrors.length;
    // Also count INFO from validationErrors if present
    const allErrors = safeCalculated?.validationErrors ?? [];
    const dInfos = allErrors.filter((e: { type: string }) => e.type === 'INFO').length;
    const rCrits = rowHealth?.criticals ?? 0;
    const rWarns = rowHealth?.warnings ?? 0;
    const rInfos = rowHealth?.infos ?? 0;
    const totalCrits = dCrits + rCrits;
    const totalWarns = dWarns + rWarns;
    const totalInfos = dInfos + rInfos;
    return {
      criticals: totalCrits,
      warnings: totalWarns,
      infos: totalInfos,
      highestSeverity: totalCrits > 0 ? 'CRITICAL' : totalWarns > 0 ? 'WARNING' : totalInfos > 0 ? 'INFO' : 'OK',
    };
  }, [criticalErrors, warningErrors, safeCalculated, rowHealth]);

  const handleVHSave = (val: string) => { saveVH(path, val); setIsEditingVH(false); };
  const handleTotalSave = (val: string) => { saveTotal(path, row, val); setIsEditingTotal(false); };

  // Detect annex reference in formula (e.g. =AnexoI, =TotalAnexoIII)
  const annexMatch = React.useMemo(() => {
    const raw = (row.totalFormula || row.formula || row.vhFormula || '').replace(/^=\s*/, '').trim();
    const m = raw.match(/^(Total)?[Aa]nexo([IVXLC]+)$/i);
    if (m) return m[2]; // annex ID
    // Also check calculationMethod
    if (row.calculationMethod === 'ANEXO' || row.calculationMethod === 'ANEXO_REF') {
      const ref = row.baseDeCalculoRef || '';
      const rm = ref.match(/^(Total)?[Aa]nexo([IVXLC]+)$/i);
      if (rm) return rm[2];
    }
    return null;
  }, [row.totalFormula, row.formula, row.vhFormula, row.calculationMethod, row.baseDeCalculoRef]);

  const annexRef = annexMatch ? annexes.find(a => a.id === annexMatch) : null;

  // §3B: cell selection classes
  const cellSelClasses = (colIdx: number) => {
    const inRange = !!selRange && colIdx >= selRange[0] && colIdx <= selRange[1];
    const isActive = activeCol === colIdx;
    return cn(
      inRange && 'bg-primary/[0.08]',
      isActive && 'ring-2 ring-primary ring-inset bg-primary/[0.10]',
    );
  };

  // §3B: click = select; click on already-selected = edit; double-click = edit
  const clickCell = (colIdx: number, startEdit: () => void) => {
    if (Date.now() < suppressCellClickUntil) return;
    if (activeCol === colIdx) { startEdit(); return; }
    onCellSelect?.(colIdx);
  };

  return (
    <>
      <TableRow className={cn(
        "h-7 text-xs transition-colors group border-b border-border/15",
        "hover:bg-primary/[0.03]",
        isResult && "bg-primary/[0.04] font-semibold",
        !isResult && globalIndex % 2 === 0 && "bg-muted/[0.15]",
        mergedHealth.highestSeverity === 'CRITICAL' && "bg-destructive/[0.03]",
        mergedHealth.highestSeverity === 'WARNING' && !isResult && "bg-warning/[0.02]"
      )}>
        {/* Numbering — read-only (derived) */}
        <TableCell
          data-cell={`${row.id}:0`}
          style={{ width: colWidths.no }}
          className={cn("px-1.5 py-0 text-center text-xs font-bold text-muted-foreground/80 tabular-nums border-r border-border/15", cellSelClasses(COL_INDEX.no))}
        >
          {numbering}
        </TableCell>

        {/* Concepto — editable */}
        <TableCell
          data-cell={`${row.id}:1`}
          style={{ paddingLeft: `${level * 14 + 6}px`, maxWidth: colWidths.label }}
          className={cn("px-1.5 py-0 font-medium text-foreground border-r border-border/15", cellSelClasses(COL_INDEX.label))}
          onClick={() => clickCell(COL_INDEX.label, () => setIsEditingLabel(true))}
          onDoubleClick={() => setIsEditingLabel(true)}
        >
          <div className="relative flex items-center gap-1 min-w-0 group/row">
            {hasChildren ? (
              <button type="button"
                onClick={(e) => { e.stopPropagation(); onToggleExpand(); }}
                className="min-h-[24px] min-w-[24px] flex items-center justify-center rounded hover:bg-primary/10 shrink-0"
                aria-label={isExpanded ? `Contraer ${row.label}` : `Expandir ${row.label}`}
              >
                <ChevronRight className={cn('w-3 h-3 transition-transform', isExpanded && 'rotate-90')} />
              </button>
            ) : (
              <CornerDownRight className="w-3 h-3 text-muted-foreground/70 shrink-0 ml-0.5" />
            )}

            {isEditingLabel ? (
              <Input
                autoFocus
                className="h-6 text-xs py-0 border-primary/40"
                defaultValue={row.label}
                aria-label={`Nombre del concepto ${row.label}`}
                onBlur={(e) => {
                  setField(path, 'label', e.target.value);
                  setIsEditingLabel(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setField(path, 'label', (e.target as HTMLInputElement).value);
                    setIsEditingLabel(false);
                  }
                  if (e.key === 'Escape') setIsEditingLabel(false);
                }}
              />
            ) : (
              <span
                role="button"
                tabIndex={0}
                className="truncate flex-1 cursor-text hover:text-primary transition-colors"
                onClick={(e) => { e.stopPropagation(); clickCell(COL_INDEX.label, () => setIsEditingLabel(true)); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setIsEditingLabel(true); } }}
              >
                {row.label}
              </span>
            )}

            {/* Annex navigation link — 44px minimum touch target */}
            {annexRef && onNavigateToAnnex && (
              <TTip term={`Ir al Anexo ${annexRef.id}`} description={`Abrir ${annexRef.title} (${annexRef.id})`}>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onNavigateToAnnex(annexRef.id); }}
                  className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded-md hover:bg-warning/10 shrink-0 text-warning/70 hover:text-warning transition-colors ml-1"
                  aria-label={`Ir al Anexo ${annexRef.id}: ${annexRef.title}`}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </TTip>
            )}

            {/* Row Health Indicator (ISA 540 §35) — inline with label */}
            <RowHealthIndicator health={mergedHealth} rowId={row.id} />

            {/* Actions — DOS superficies con EXACTAMENTE los mismos handlers:
                (1) Escritorio (hover disponible, ≥sm): overlay flotante por
                hover — sin regresión respecto al piloto #1855. Se limita a
                dispositivos CON hover para no solaparse con el menú táctil
                (en táctil era invisible y swallowea taps: hazard preexistente).
                (2) Táctil / sin hover / ventanas <sm: disparador ⋮ SIEMPRE
                visible (sin dependencia de hover) que abre un menú compacto
                accesible (Radix: teclado, foco, aria-haspopup/expanded) con
                objetivo táctil ≥44×44 px (visual 28px + hit-area ::before).
                PARITY-REMEDIATION-001: BEFORE medido — 0/5 acciones visibles
                ni enfocables @360/390/430 (display:none <sm) y 0/5 visibles
                con foco invisible @740×360 (hover-only); handlers intactos. */}
            <div className="hidden sm:[@media(hover:hover)]:flex absolute right-0 top-1/2 -translate-y-1/2 items-center gap-0 opacity-0 group-hover:opacity-100 transition-opacity bg-card/95 border border-border/40 rounded-md px-0.5 shadow-sm z-10">
              <Button variant="ghost" size="icon" type="button" className="h-5 w-5 text-muted-foreground hover:bg-primary/10 hover:text-primary" onClick={() => reorderMainRow(path, 'up')} aria-label={`Subir ${row.label}`}>
                <ChevronUp className="h-3 w-3" />
              </Button>
              <Button variant="ghost" size="icon" type="button" className="h-5 w-5 text-muted-foreground hover:bg-primary/10 hover:text-primary" onClick={() => reorderMainRow(path, 'down')} aria-label={`Bajar ${row.label}`}>
                <ChevronDown className="h-3 w-3" />
              </Button>
              <TTip term="Restablecer Fórmula" description="Restaura la fórmula original de la Plantilla Nueva Ficha para esta fila">
                <Button variant="ghost" size="icon" type="button" className="h-5 w-5 text-violet-500 hover:bg-violet-500/10" onClick={() => applySuggested(row.id, path)} aria-label={`Restablecer fórmula de ${row.label}`}>
                  <Wand2 className="h-3 w-3" />
                </Button>
              </TTip>
              <Button variant="ghost" size="icon" type="button" className="h-5 w-5 text-primary hover:bg-primary/10" onClick={() => addMainRow([...path, 'children'])} aria-label={`Agregar fila a ${row.label}`}>
                <Plus className="h-3 w-3" />
              </Button>
              <Button variant="ghost" size="icon" type="button" className="h-5 w-5 text-destructive hover:bg-destructive/10" onClick={() => setDeleteTarget(true)} aria-label={`Eliminar ${row.label}`}>
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>

            {/* Superficie táctil: menú de acciones de fila (PARITY-REMEDIATION-001).
                Mismos handlers/operaciones que el overlay de escritorio — sin
                duplicar lógica de negocio. Objetivo táctil: 28px visual +
                hit-area ::before (−inset-[9px] sobre padding-box 26px) = 44×44 px. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  className="absolute right-0 top-1/2 -translate-y-1/2 justify-center bg-card/95 border border-border/40 rounded-md shadow-sm z-10 text-muted-foreground hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-primary/60 sm:[@media(hover:hover)]:hidden before:absolute before:-inset-[9px] before:content-['']"
                  style={{ width: '28px', height: '28px' }}
                  aria-label={`Acciones de fila: ${row.label}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52 text-xs">
                <DropdownMenuItem className="min-h-[44px] gap-2.5 text-xs" onSelect={() => { suppressGhostClickAfterMenuAction(); reorderMainRow(path, 'up'); }} aria-label={`Subir ${row.label}`}>
                  <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Subir</span>
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-[44px] gap-2.5 text-xs" onSelect={() => { suppressGhostClickAfterMenuAction(); reorderMainRow(path, 'down'); }} aria-label={`Bajar ${row.label}`}>
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Bajar</span>
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-[44px] gap-2.5 text-xs" onSelect={() => { suppressGhostClickAfterMenuAction(); applySuggested(row.id, path); }} aria-label={`Restablecer fórmula de ${row.label}`}>
                  <Wand2 className="h-3.5 w-3.5 text-violet-500" />
                  <span>Restablecer fórmula</span>
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-[44px] gap-2.5 text-xs" onSelect={() => { suppressGhostClickAfterMenuAction(); addMainRow([...path, 'children']); }} aria-label={`Agregar fila a ${row.label}`}>
                  <Plus className="h-3.5 w-3.5 text-primary" />
                  <span>Agregar fila</span>
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-[44px] gap-2.5 text-xs text-destructive focus:text-destructive" onSelect={() => { suppressGhostClickAfterMenuAction(); setDeleteTarget(true); }} aria-label={`Eliminar ${row.label}`}>
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Eliminar</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </TableCell>

        {/* UM — editable */}
        <TableCell
          data-cell={`${row.id}:2`}
          style={{ width: colWidths.um }}
          className={cn("px-1.5 py-0 text-center border-r border-border/15 italic text-muted-foreground/80 font-mono text-xs cursor-pointer hover:bg-primary/5", cellSelClasses(COL_INDEX.um))}
          onClick={() => { if (isEditingUM) return; clickCell(COL_INDEX.um, () => setIsEditingUM(true)); }}
          onDoubleClick={() => { if (isEditingUM) return; setIsEditingUM(true); }}
        >
          {isEditingUM ? (
            <Input
              autoFocus
              className="h-5 text-xs px-0.5 py-0 text-center font-mono"
              defaultValue={row.um || row.unit || "Pesos"}
              onBlur={(e) => { setField(path, "um", e.target.value); setIsEditingUM(false); }}
              onKeyDown={(e) => { if (e.key === "Enter") { setField(path, "um", (e.target as HTMLInputElement).value); setIsEditingUM(false); } if (e.key === "Escape") setIsEditingUM(false); }}
            />
          ) : (
            row.um || row.unit || "Pesos"
          )}
        </TableCell>

        {/* Valor Histórico — SUBDUED: reference input value (editable) */}
        <TableCell
          data-cell={`${row.id}:3`}
          style={{ width: colWidths.vh }}
          className={cn("px-1.5 py-0 text-right border-r border-border/15 text-muted-foreground/80 text-xs", !hasChildren ? "cursor-pointer hover:bg-muted/30" : "cursor-default opacity-60", cellSelClasses(COL_INDEX.vh))}
          onClick={() => { if (isEditingVH) return; clickCell(COL_INDEX.vh, () => { if (!hasChildren) setIsEditingVH(true); }); }}
          onDoubleClick={() => { if (isEditingVH) return; if (!hasChildren) setIsEditingVH(true); }}
        >
          {isEditingVH ? (
            <FormulaEditor
              initialValue={row.vhFormula || String(row.valorHistorico || 0)}
              onSave={handleVHSave}
              onCancel={() => setIsEditingVH(false)}
              suggestions={suggestions}
              cell={{
                rowId: row.id,
                field: 'vh',
                rowLabel: row.label,
                sectionLabel: item.sectionLabel,
                numbering,
                columnName: 'Valor Histórico',
                currentFormula: row.vhFormula || null,
                currentValue: safeCalculated.calculatedVH ?? safeCalculated.valorHistorico ?? 0,
                suggestions,
              }}
            />
          ) : (
            <div className="flex items-center justify-end gap-0.5">
              <Input
                type="text"
                className={cn(
                  "h-6 text-right text-xs px-1 cursor-pointer flex-1 tabular-nums text-muted-foreground/90",
                  "bg-transparent border-transparent hover:border-border/50 focus-visible:ring-0",
                  (hasChildren || row.vhFormula) && "bg-muted/20 border-border/30 border-dashed"
                )}
                value={hasChildren
                  ? formatAccounting(safeCalculated.calculatedVH ?? safeCalculated.valorHistorico ?? 0)
                  : (row.vhFormula
                    ? formatAccounting(safeCalculated.calculatedVH ?? safeCalculated.valorHistorico ?? 0)
                    : formatAccounting(safeCalculated.calculatedVH ?? row.valorHistorico ?? 0))}
                readOnly={true}
                aria-label={`VH de ${row.label}`}
              />
              {row.vhFormula && <FunctionSquare className="w-2.5 h-2.5 text-primary/70 shrink-0" />}
              {isRowPercent && <span className="text-xs font-bold text-muted-foreground/80">%</span>}
            </div>
          )}
        </TableCell>

        {/* Total — PRIMARY COLUMN: calculated result with maximum visual emphasis (editable formula) */}
        <TableCell
          data-cell={`${row.id}:4`}
          style={{ width: colWidths.total }}
          className={cn("px-1.5 py-0 text-right border-r-2 border-primary/30 bg-primary/10 tabular-nums text-base transition-colors", !hasChildren ? "cursor-pointer hover:bg-primary/10" : "cursor-default", cellSelClasses(COL_INDEX.total))}
          onClick={() => { if (isEditingTotal) return; clickCell(COL_INDEX.total, () => { if (!hasChildren) setIsEditingTotal(true); }); }}
          onDoubleClick={() => { if (isEditingTotal) return; if (!hasChildren) setIsEditingTotal(true); }}
        >
          {isEditingTotal ? (
            <FormulaEditor
              initialValue={row.formula || row.totalFormula || String(safeCalculated.total ?? 0)}
              onSave={handleTotalSave}
              onCancel={() => setIsEditingTotal(false)}
              suggestions={suggestions}
              cell={{
                rowId: row.id,
                field: 'total',
                rowLabel: row.label,
                sectionLabel: item.sectionLabel,
                numbering,
                columnName: 'TOTAL',
                currentFormula: row.formula || row.totalFormula || null,
                currentValue: safeCalculated.total ?? 0,
                suggestions,
              }}
            />
          ) : (
            <div className="flex items-center justify-end gap-0.5">
              <span className={cn("font-black", (row.formula || row.totalFormula) && "underline decoration-primary/20 decoration-dotted underline-offset-2")}>
                {safeCalculated.error || safeCalculated.nonConverged ? (
                  <span className="font-bold text-destructive" title={safeCalculated.error?.message || 'Cálculo no convergido'}>— error</span>
                ) : (
                  formatAccounting(safeCalculated.total)
                )}
              </span>
              {criticalErrors.length > 0 && <XCircle className="w-2.5 h-2.5 text-destructive shrink-0" />}
              {hasEngineWarnings && <Sparkles className="w-2.5 h-2.5 text-primary/70 animate-pulse shrink-0" />}
            </div>
          )}
        </TableCell>
      </TableRow>

      {/* Delete Dialog */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar este concepto?</AlertDialogTitle>
            <AlertDialogDescription>Esta acción eliminará el concepto y todos sus hijos. No se puede deshacer.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => { removeMainRow(path); setDeleteTarget(false); toast.success("Concepto eliminado"); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
});

DataRow.displayName = 'FlatDataRow';

// ── Column resize handle ──────────────────────────────────────────────

const ColResizeHandle: React.FC<{ onResizeStart: (e: React.MouseEvent) => void }> = ({ onResizeStart }) => (
  <span
    role="separator"
    aria-orientation="vertical"
    onMouseDown={onResizeStart}
    onDoubleClick={(e) => { e.stopPropagation(); }}
    title="Arrastra para ajustar el ancho de la columna"
    className="absolute right-0 top-0 bottom-0 w-[7px] cursor-col-resize hover:bg-primary/30 active:bg-primary/50 z-10 touch-none"
  />
);

// ── Main Component ───────────────────────────────────────────────────

const CostSheetFlatTable: React.FC<CostSheetFlatTableProps> = ({
  sections,
  calculatedValues,
  annexes,
  deepValidationErrors = [],
  onNavigateToAnnex
}) => {
  const t = useTranslations('costSheet');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [collapsedRows, setCollapsedRows] = useState<Record<string, boolean>>({});
  const [activeSectionForActions, setActiveSectionForActions] = useState<{ section: CostSheetSection; index: number } | null>(null);
  const [importingSectionIndex, setImportingSectionIndex] = useState<number | null>(null);

  // §3B: persisted column widths (each column independent, localStorage)
  const [colWidths, setColWidths] = useState<{ no: number; um: number; vh: number; total: number }>(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(WIDTHS_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          no: Math.min(Math.max(parsed.no ?? DEFAULT_WIDTHS.no, MIN_WIDTHS.no), MAX_WIDTHS.no),
          um: Math.min(Math.max(parsed.um ?? DEFAULT_WIDTHS.um, MIN_WIDTHS.um), MAX_WIDTHS.um),
          vh: Math.min(Math.max(parsed.vh ?? DEFAULT_WIDTHS.vh, MIN_WIDTHS.vh), MAX_WIDTHS.vh),
          total: Math.min(Math.max(parsed.total ?? DEFAULT_WIDTHS.total, MIN_WIDTHS.total), MAX_WIDTHS.total),
        };
      }
    } catch { /* localStorage indisponible */ }
    return { ...DEFAULT_WIDTHS };
  });

  // §3B: cell selection (r/c over VISIBLE data rows × 5 columns)
  const [selection, setSelection] = useState<CellSel | null>(null);
  const [anchor, setAnchor] = useState<CellSel | null>(null);
  const [editRequest, setEditRequest] = useState<{ rowId: string; field: 'label' | 'um' | 'vh' | 'total' } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  // Responsive-expert-table-001: ancho explícito de CONCEPTO + estado de
  // indicadores de desplazamiento medidos sobre el CONTENEDOR REAL de scroll.
  // El scroll horizontal ocurre en el wrapper compartido del componente Table
  // ([data-slot="table-container"], .table-scroll-wrapper con overflow-x:auto
  // !important en components.css) — el .excel-scroll exterior nunca scrollea;
  // por eso los indicadores se posicionan sobre el bloque que contiene al
  // wrapper y su estado se mide dentro de él.
  const excelScrollRef = useRef<HTMLDivElement>(null);
  const [labelWidth, setLabelWidth] = useState<number>(LABEL_MIN_WIDTH);
  const [railState, setRailState] = useState<{ canLeft: boolean; canRight: boolean }>({ canLeft: false, canRight: false });

  const sectionInputRef = useRef<HTMLInputElement>(null);
  const updateValue = useCostSheetStore(state => state.updateValue);
  const addMainRow = useCostSheetStore(state => state.addMainRow);
  const removeMainSection = useCostSheetStore(state => state.removeMainSection);

  // Persist widths whenever they change (mission: "conservar los anchos personalizados")
  useEffect(() => {
    try {
      window.localStorage.setItem(WIDTHS_KEY, JSON.stringify(colWidths));
    } catch { /* noop */ }
  }, [colWidths]);

  // Responsive-expert-table-001: (1) CONCEPTO con ancho explícito ≥180px para
  // que el colgroup nunca la aplaste a 0px en pantallas estrechas; en anchos
  // con espacio disponible la columna sigue llenando el resto (comportamiento
  // desktop actual). (2) Indicadores de desplazamiento solo cuando existe
  // overflow real, medidos sobre el wrapper real (no sobre el viewport).
  useEffect(() => {
    const host = excelScrollRef.current;
    if (!host || typeof window === 'undefined') return;
    const measure = () => {
      const wrapper = host.querySelector<HTMLElement>('[data-slot="table-container"]');
      if (!wrapper) return;
      const pad = parseFloat(getComputedStyle(wrapper).paddingRight) || 0;
      const contentW = Math.max(host.clientWidth - pad, 0);
      const fixedSum = colWidths.no + colWidths.um + colWidths.vh + colWidths.total;
      const nextLabel = Math.max(LABEL_MIN_WIDTH, contentW - fixedSum - LABEL_DISTRIB_ALLOWANCE);
      setLabelWidth(prev => (prev === nextLabel ? prev : nextLabel));
      const canLeft = wrapper.scrollLeft > 1;
      const canRight = wrapper.scrollLeft + wrapper.clientWidth < wrapper.scrollWidth - 1;
      setRailState(prev => (prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight }));
    };
    measure();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(host);
    } else {
      window.addEventListener('resize', measure); // fallback jsdom/entornos sin RO
    }
    const wrapper = host.querySelector<HTMLElement>('[data-slot="table-container"]');
    wrapper?.addEventListener('scroll', measure, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      wrapper?.removeEventListener('scroll', measure);
    };
  }, [colWidths, labelWidth]);

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>, index: number) => {
    void handleImportSectionExcel(e, index, sections, updateValue);
  };

  const toggleSection = (sectionId: string) => {
    setCollapsedSections(prev => ({ ...prev, [sectionId]: !prev[sectionId] }));
  };

  const toggleRow = (rowId: string) => {
    setCollapsedRows(prev => ({ ...prev, [rowId]: !prev[rowId] }));
  };

  // Build flat list
  const flatItems = useMemo(() => buildFlatList(sections), [sections]);

  // §3B: visible data rows only (for selection arithmetic)
  const visibleItems = useMemo(() => {
    const result: FlatItem[] = [];
    let skipUntilNextDivider = false;
    const collapsedAncestors = new Set<string>();

    for (const item of flatItems) {
      if (item.isSectionHeader) {
        skipUntilNextDivider = !!collapsedSections[item.sectionId];
        collapsedAncestors.clear();
        result.push(item);
        continue;
      }
      if (skipUntilNextDivider) continue;

      if (item.parentRowId && collapsedAncestors.has(item.parentRowId)) continue;

      result.push(item);

      const rowItem = item as FlatRow;
      if (rowItem.row?.children?.length && collapsedRows[rowItem.row.id]) {
        collapsedAncestors.add(rowItem.row.id);
      }
    }
    return result;
  }, [flatItems, collapsedSections, collapsedRows]);

  const visibleDataRows = useMemo(
    () => visibleItems.filter(i => !i.isSectionHeader) as FlatRow[],
    [visibleItems]
  );

  // §3B: clear editRequest shortly after it's consumed (one-shot semantics)
  useEffect(() => {
    if (!editRequest) return;
    const h = setTimeout(() => setEditRequest(null), 300);
    return () => clearTimeout(h);
  }, [editRequest]);

  // Build per-row health map from deepValidationErrors (ISA 540 §35)
  const rowHealthMap = useMemo(() => {
    const map = new Map<string, RowHealthStatus>();
    deepValidationErrors.forEach(err => {
      const key = err.rowId || '_unknown';
      const existing = map.get(key) || { criticals: 0, warnings: 0, infos: 0, highestSeverity: 'OK' as const };
      if (err.type === 'CRITICAL') existing.criticals++;
      else if (err.type === 'WARNING') existing.warnings++;
      else existing.infos++;
      existing.highestSeverity = existing.criticals > 0 ? 'CRITICAL' : existing.warnings > 0 ? 'WARNING' : existing.infos > 0 ? 'INFO' : 'OK';
      map.set(key, existing);
    });
    return map;
  }, [deepValidationErrors]);

  const suggestions = useFormulaSuggestions(sections, annexes);

  const totalRows = flatItems.filter(i => !i.isSectionHeader).length;

  // ── §3B: column resize (drag) ───────────────────────────────────────
  const startColResize = useCallback((col: 'no' | 'um' | 'vh' | 'total') => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = colWidths[col];
    const move = (ev: MouseEvent) => {
      const delta = ev.clientX - startX;
      const next = Math.min(Math.max(startW + delta, MIN_WIDTHS[col]), MAX_WIDTHS[col]);
      setColWidths(prev => ({ ...prev, [col]: next }));
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      document.body.style.cursor = '';
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    document.body.style.cursor = 'col-resize';
  }, [colWidths]);

  // ── §3B: selection helpers ──────────────────────────────────────────
  const clampSel = useCallback((r: number, c: number): CellSel => ({
    r: Math.min(Math.max(r, 0), Math.max(visibleDataRows.length - 1, 0)),
    c: Math.min(Math.max(c, 0), FC_COLUMNS.length - 1),
  }), [visibleDataRows.length]);

  const focusCellDom = useCallback((sel: CellSel) => {
    const row = visibleDataRows[sel.r];
    if (!row) return;
    const el = gridRef.current?.querySelector<HTMLElement>(
      `[data-cell="${CSS.escape(row.row.id)}:${sel.c}"]`
    );
    // Guard jsdom/SSR (patrón piloto tabs): scrollIntoView puede no existir
    if (typeof el?.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [visibleDataRows]);

  const rangeBounds = useMemo((): { r0: number; c0: number; r1: number; c1: number } | null => {
    if (!selection) return null;
    const a = anchor ?? selection;
    return {
      r0: Math.min(a.r, selection.r),
      c0: Math.min(a.c, selection.c),
      r1: Math.max(a.r, selection.r),
      c1: Math.max(a.c, selection.c),
    };
  }, [selection, anchor]);

  // ── §3B: copy (Ctrl+C → TSV) / paste (Ctrl+V → fill block) ─────────
  const cellRawValue = useCallback((row: FlatRow, col: number): string => {
    const calc = calculatedValues?.[row.row.id];
    switch (col) {
      case 0: return row.numbering;
      case 1: return row.row.label ?? '';
      case 2: return row.row.um || row.row.unit || 'Pesos';
      case 3: return row.row.vhFormula ?? String(calc?.calculatedVH ?? row.row.valorHistorico ?? 0);
      default: return row.row.formula || row.row.totalFormula || String(calc?.total ?? 0);
    }
  }, [calculatedValues]);

  const handleGridCopy = useCallback((e: React.ClipboardEvent) => {
    if (eventFromCellEditor(e.target)) return; // copiar dentro del input = copia nativa
    if (!rangeBounds || !visibleDataRows.length) return;
    const { r0, c0, r1, c1 } = rangeBounds;
    const lines: string[] = [];
    for (let r = r0; r <= Math.min(r1, visibleDataRows.length - 1); r++) {
      const cells: string[] = [];
      for (let c = c0; c <= c1; c++) cells.push(cellRawValue(visibleDataRows[r], c));
      lines.push(cells.join('\t'));
    }
    e.clipboardData.setData('text/plain', lines.join('\n'));
    e.preventDefault();
    if ((c1 - c0) * (r1 - r0) === 0) toast.success('Celda copiada');
    else toast.success(`Rango copiado (${(r1 - r0 + 1)}×${(c1 - c0 + 1)})`);
  }, [rangeBounds, visibleDataRows, cellRawValue]);

  const { saveVH, saveTotal, setField } = useCellEditor();

  const handleGridPaste = useCallback((e: React.ClipboardEvent) => {
    if (eventFromCellEditor(e.target)) return; // pegar dentro del input = pegado nativo
    if (!selection || !visibleDataRows.length) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();

    const lines = text.replace(/\r/g, '').split('\n').filter(l => l.length > 0);
    if (lines.length === 0) return;
    const cols0 = lines[0].split('\t').length;
    const targetRow = visibleDataRows[selection.r];
    if (!targetRow) return;

    let applied = 0;
    let skipped = 0;
    for (let i = 0; i < lines.length; i++) {
      const rowItem = visibleDataRows[selection.r + i];
      if (!rowItem) { skipped++; continue; }
      const cells = lines[i].split('\t');
      for (let j = 0; j < cols0; j++) {
        const colIdx = selection.c + j;
        if (colIdx > FC_COLUMNS.length - 1) break;
        const raw = cells[j] ?? '';
        const field = EDITABLE_FIELDS[FC_COLUMNS[colIdx]];
        if (!field) continue; // col 'no' es derivada — no se escribe
        if (raw === '') continue;
        const path = rowItem.fullPath;
        if (field === 'label' || field === 'um') {
          setField(path, field, raw);
        } else if (field === 'vh') {
          saveVH(path, raw);
        } else {
          saveTotal(path, rowItem.row, raw);
        }
        applied++;
      }
    }
    if (applied > 0) {
      toast.success(`Pegado aplicado en ${applied} celda${applied > 1 ? 's' : ''}${skipped > 0 ? ` · ${skipped} fila(s) fuera de rango omitidas` : ''}`);
    } else {
      toast.info('Nada aplicable: las celdas destino no son editables o el portapapeles estaba vacío');
    }
  }, [selection, visibleDataRows, setField, saveVH, saveTotal]);

  // ── §3B: keyboard navigation over the grid ─────────────────────────
  /** FP-UX-003: true si el evento nace dentro de un editor de celda abierto
   *  (input/textarea del FormulaEditor, etiqueta o UM). En ese caso el EDITOR
   *  manda: Enter guarda, Esc cancela, flechas mueven el cursor — el grid NO
   *  interpreta nada (antes, Enter re-abría el editor que handleSave acababa
   *  de cerrar vía setEditRequest) y Ctrl+C/V copia/pega nativamente. */
  const eventFromCellEditor = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    if (!el || typeof el.closest !== 'function') return false;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return true;
    return !!el.closest('.group\\/formula');
  };

  const handleGridKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (eventFromCellEditor(e.target)) return;
    if (!selection || visibleDataRows.length === 0) return;
    const { r, c } = selection;
    const mod = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;

    if (mod && (e.key === 'c' || e.key === 'C')) return; // handled by onCopy
    if (mod && (e.key === 'v' || e.key === 'V')) return; // handled by onPaste

    const move = (nr: number, nc: number, extend = false) => {
      const next = clampSel(nr, nc);
      if (extend) { if (!anchor) setAnchor(selection); }
      else setAnchor(null);
      setSelection(next);
      focusCellDom(next);
    };

    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault(); move(r - 1, c, shift); return;
      case 'ArrowDown':
        e.preventDefault(); move(r + 1, c, shift); return;
      case 'ArrowLeft':
        e.preventDefault(); move(r, c - 1, shift); return;
      case 'ArrowRight':
        e.preventDefault(); move(r, c + 1, shift); return;
      case 'Home':
        e.preventDefault(); move(r, 0, shift); return;
      case 'End':
        e.preventDefault(); move(r, FC_COLUMNS.length - 1, shift); return;
      case 'Tab':
        e.preventDefault(); move(r, shift ? c - 1 : c + 1); return;
      case 'Enter':
      case 'F2': {
        e.preventDefault();
        const row = visibleDataRows[r];
        if (!row) return;
        const field = EDITABLE_FIELDS[FC_COLUMNS[c]];
        if (!field) { toast.info('La columna No. es derivada — no es editable'); return; }
        if ((field === 'vh' || field === 'total') && row.row.children?.length) {
          toast.info('Las filas con subfilas calculan por sumatoria — edite sus subfilas');
          return;
        }
        setEditRequest({ rowId: row.row.id, field });
        return;
      }
      case 'Escape':
        e.preventDefault();
        setSelection(null);
        setAnchor(null);
        return;
      default:
        return;
    }
  }, [selection, anchor, visibleDataRows, clampSel, focusCellDom]);

  const handleCellSelect = useCallback((rowId: string, col: number) => {
    const r = visibleDataRows.findIndex(i => i.row.id === rowId);
    if (r < 0) return;
    setAnchor(null);
    setSelection({ r, c: col });
  }, [visibleDataRows]);

  // Selected row lookup for props computation
  const selectionRowId = selection ? visibleDataRows[selection.r]?.row.id : undefined;

  return (
    <div className="space-y-3 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Stats bar */}
      <div className="flex items-center justify-between px-3 py-1.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono">{sections.length} secciones</span>
          <span className="font-mono">{totalRows} filas</span>
          {(railState.canLeft || railState.canRight) && (
            <span className="inline-flex items-center gap-1 text-primary/80 font-semibold whitespace-nowrap">
              <MoveHorizontal className="w-3 h-3" aria-hidden="true" />
              <span>desliza para ver todas las columnas</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-muted-foreground/70">
          <MousePointerClick className="w-3 h-3" aria-hidden="true" />
          <span>clic selecciona · doble clic / Enter edita</span>
          <Keyboard className="w-3 h-3" aria-hidden="true" />
          <span className="hidden sm:inline">flechas · Tab · Ctrl+C/V</span>
        </div>
      </div>

      {/* Precio de Venta — always visible above table */}
      <div className="sticky top-[48px] z-20 bg-primary/5 backdrop-blur-xl border border-primary/20 rounded-xl px-4 py-2 flex items-center justify-between">
        <span className="font-black text-xs uppercase tracking-[0.15em] text-primary">Precio de Venta Sugerido</span>
        <span className="font-black text-base tabular-nums text-primary bg-primary/10 px-3 py-1 rounded-lg border border-primary/20">
          ${formatAccounting(calculatedValues?.['14.1']?.total ?? 0)}
        </span>
      </div>

      {/* Excel-like Table — §3B: focusable grid with selection/keyboard/copy/paste/resize */}
      <div
        ref={gridRef}
        tabIndex={0}
        role="grid"
        aria-label="Estructura de costos — tabla tipo hoja de cálculo"
        onKeyDown={handleGridKeyDown}
        onCopy={handleGridCopy}
        onPaste={handleGridPaste}
        className="border border-border/60 rounded-xl overflow-hidden shadow-sm bg-card outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <div ref={excelScrollRef} className="relative overflow-x-auto excel-scroll">
          <Table className="w-full border-collapse table-fixed" style={{ borderSpacing: 0 }}>
            <colgroup>
              <col style={{ width: colWidths.no }} />
              <col style={{ width: labelWidth }} />
              <col style={{ width: colWidths.um }} />
              <col style={{ width: colWidths.vh }} />
              <col style={{ width: colWidths.total }} />
            </colgroup>
            {/* Frozen Header — §3B: resize handles on borders */}
            <TableHeader className="sticky top-0 z-20">
              <TableRow className="bg-muted/80 hover:bg-transparent border-b border-border/40 h-7">
                <TableHead style={{ width: colWidths.no }} className="relative px-1.5 py-0 text-center text-xs font-black tracking-widest text-muted-foreground/70 border-r border-border/20">
                  No.
                  <ColResizeHandle onResizeStart={startColResize('no')} />
                </TableHead>
                <TableHead className="px-2 py-0 text-left text-xs font-black tracking-widest text-muted-foreground/70 border-r border-border/20" style={{ maxWidth: labelWidth }}>CONCEPTO</TableHead>
                <TableHead style={{ width: colWidths.um }} className="relative px-1.5 py-0 text-center text-xs font-black tracking-widest text-muted-foreground/70 border-r border-border/20">
                  <TTip term="Unidad de Medida" description="Unidad en que se expresa el concepto (Pesos, kg, m³, etc.)">
                    <span className="opacity-70">UM</span>
                  </TTip>
                  <ColResizeHandle onResizeStart={startColResize('um')} />
                </TableHead>
                <TableHead style={{ width: colWidths.vh }} className="relative px-1.5 py-0 text-right text-xs font-medium tracking-widest text-muted-foreground/70 bg-muted/10 border-r border-border/15">
                  <TTip term="Valor Histórico" description="Costo base unitario de entrada. Clic para editar o usar fórmulas con =">
                    {/* whitespace-normal: permite el salto de línea del header
                        para que su max-content no expanda la columna VH por
                        encima de su ancho especificado (120px) en el régimen
                        width:max-content del CSS compartido. */}
                    <span className="text-muted-foreground/80 whitespace-normal leading-tight">VALOR HISTÓRICO</span>
                  </TTip>
                  <ColResizeHandle onResizeStart={startColResize('vh')} />
                </TableHead>
                <TableHead style={{ width: colWidths.total }} className="relative px-1.5 py-0 text-right text-xs font-black tracking-widest text-primary bg-primary/10 border-r-2 border-primary/30 shadow-sm">
                  <TTip term="Total" description="Resultado calculado. Clic para editar fórmula con =">
                    <span className="text-primary">TOTAL</span>
                  </TTip>
                  <ColResizeHandle onResizeStart={startColResize('total')} />
                </TableHead>
              </TableRow>
            </TableHeader>

            <TableBody>
              {visibleItems.map((item, idx) => {
                if (item.isSectionHeader) {
                  return (
                    <SectionDividerRow
                      key={`divider-${item.sectionId}`}
                      divider={item}
                      isCollapsed={!!collapsedSections[item.sectionId]}
                      onToggle={() => toggleSection(item.sectionId)}
                      sectionColorIdx={item.sectionIndex}
                      section={sections[item.sectionIndex]}
                      calculatedValues={calculatedValues}
                      onOpenActions={() => setActiveSectionForActions({ section: sections[item.sectionIndex], index: item.sectionIndex })}
                    />
                  );
                }

                // §3B: selection props for this row
                const dataIdx = visibleDataRows.indexOf(item);
                const inRange = !!(rangeBounds && dataIdx >= rangeBounds.r0 && dataIdx <= rangeBounds.r1);
                const isActiveRow = !!(selection && selectionRowId === item.row.id);
                const selRangeCols = inRange && rangeBounds
                  ? ([rangeBounds.c0, rangeBounds.c1] as [number, number])
                  : null;
                const editReq = editRequest && editRequest.rowId === item.row.id ? editRequest.field : null;

                return (
                  <DataRow
                    key={item.row.id}
                    item={item}
                    calculatedValues={calculatedValues}
                    annexes={annexes}
                    suggestions={suggestions}
                    allSections={sections}
                    isExpanded={!collapsedRows[item.row.id]}
                    onToggleExpand={() => toggleRow(item.row.id)}
                    onNavigateToAnnex={onNavigateToAnnex}
                    rowHealth={rowHealthMap.get(item.row.id)}
                    selRange={selRangeCols}
                    activeCol={isActiveRow && selection ? selection.c : null}
                    onCellSelect={(col) => handleCellSelect(item.row.id, col)}
                    editRequest={editReq}
                    colWidths={{ ...colWidths, label: labelWidth }}
                  />
                );
              })}
            </TableBody>
          </Table>

          {/* Responsive-expert-table-001: indicadores de desplazamiento —
              solo cuando existe overflow real medido (no una pista falsa);
              decorativos (aria-hidden, pointer-events-none): el mecanismo de
              interacción es el scroll nativo del wrapper y el revelado del
              activo por teclado, que se conservan intactos. */}
          {railState.canLeft && (
            <div
              aria-hidden="true"
              data-testid="fc-table-scroll-left"
              className="pointer-events-none absolute left-0 inset-y-0 w-9 z-30 flex items-center justify-start rounded-l-xl bg-gradient-to-r from-background via-background/85 to-transparent"
            >
              <ChevronLeft className="w-4 h-4 text-primary/80 ml-0.5" />
            </div>
          )}
          {railState.canRight && (
            <div
              aria-hidden="true"
              data-testid="fc-table-scroll-right"
              className="pointer-events-none absolute right-0 inset-y-0 w-9 z-30 flex items-center justify-end rounded-r-xl bg-gradient-to-l from-background via-background/85 to-transparent"
            >
              <ChevronRight className="w-4 h-4 text-primary/80 mr-0.5" />
            </div>
          )}
        </div>
      </div>

      {/* Hidden file input for section import */}
      <input
        type="file"
        ref={sectionInputRef}
        className="hidden"
        accept=".xlsx,.xls"
        aria-label="Importar sección desde archivo Excel"
        onChange={(e) => {
          if (importingSectionIndex !== null) {
            handleImport(e, importingSectionIndex);
            setImportingSectionIndex(null);
          }
        }}
      />

      {/* Section Actions Panel */}
      <CostSheetSectionActionsPanel
        isOpen={!!activeSectionForActions}
        onClose={() => setActiveSectionForActions(null)}
        section={activeSectionForActions?.section ?? null}
        onExport={() => activeSectionForActions && exportSectionToExcel(activeSectionForActions.section, calculatedValues)}
        onImport={() => {
          if (activeSectionForActions) {
            setImportingSectionIndex(activeSectionForActions.index);
            setTimeout(() => sectionInputRef.current?.click(), 0);
          }
        }}
        onAddRow={() => activeSectionForActions && addMainRow(['sections', activeSectionForActions.index, 'rows'])}
        onRemove={() => {
          if (activeSectionForActions) {
            removeMainSection(activeSectionForActions.index);
            setActiveSectionForActions(null);
          }
        }}
      />

      {/* Scrollbar styles */}
      <style jsx global>{`
        .excel-scroll::-webkit-scrollbar { height: 6px; width: 6px; }
        .excel-scroll::-webkit-scrollbar-track { background: transparent; }
        .excel-scroll::-webkit-scrollbar-thumb { background: rgba(var(--primary), 0.12); border-radius: 6px; }
        .excel-scroll::-webkit-scrollbar-thumb:hover { background: rgba(var(--primary), 0.25); }
        .excel-scroll::-webkit-scrollbar-corner { background: transparent; }
      `}</style>
    </div>
  );
};

export default CostSheetFlatTable;
