'use client';

import React, { useState, useMemo, useEffect, Suspense, useCallback } from 'react';
import {
    Zap as ZapIcon,
    ArrowLeft,
    FileText,
    Save,
    ChevronRight,
} from 'lucide-react';
import { useUIStore } from '@/store';
import { useCostSheetStore } from '@/store/cost-sheet-store';
import { useCostSheetCalculator } from '@/hooks/logic/useCostSheetCalculator';
import { CostCalculationStatusBar } from './CostCalculationStatusBar';
import { useCostSheetActions } from '@/hooks/logic/useCostSheetActions';
import { useCostSheetViewState } from '@/hooks/logic/useCostSheetViewState';
import { useExpertModeState } from '@/hooks/ui/useExpertModeState';
import { useAutoSave } from '@/hooks/logic/useAutoSave';
import { useIsMobile } from '@/hooks/ui/useMobile';

import CostSheetNav from './CostSheetNav';
import CostSheetModuleNav from './CostSheetModuleNav';
import CostSheetHeaderEditor from './CostSheetHeaderEditor';
import { CostSheetMainTabs, type CostMainTab } from './CostSheetMainTabs';
import { CostSheetFichaIdBar } from './CostSheetFichaIdBar';
import { GenEasyView } from './GenEasyView';
import { ConfirmDialog } from './ConfirmDialog';
import { ExpertModeAccordion } from './ExpertModeAccordion';
import CostSheetInteractiveTable from './CostSheetInteractiveTable';
import CostSheetCardView from './CostSheetCardView';
import CostSheetAnnexEditor from './CostSheetAnnexEditor';
import CostSheetSignatureEditor from './CostSheetSignatureEditor';
import CostSheetAuditView from './CostSheetAuditView';
import CostSheetSummary from './CostSheetSummary';
import CostSheetTemplateExplorer from './CostSheetTemplateExplorer';
import { CostSheetSaveAsTemplateDialog } from './CostSheetSaveAsTemplateDialog';
import CostSheetMassiveGenerator from './CostSheetMassiveGenerator';
import CostSheetQuickMode from './CostSheetQuickMode';
import CostSheetPdfPreview from './CostSheetPdfPreview';
import CostSheetWizard from './CostSheetWizard';
import CostSheetFlatTable from './CostSheetFlatTable';
import { SteelStructureCalculator } from './SteelStructureCalculator';

import { CostSheetProblemsPanel } from './CostSheetProblemsPanel';
import { CostSheetExportModal } from './CostSheetExportModal';
import { PdfExportOverlay } from '@/components/ui/PdfExportOverlay';
import { ViewLoadingSplash } from '@/components/ui/ViewLoadingSplash';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { BaseModal } from '@/components/ui/BaseModal';
import { UpgradeModal } from '@/components/modals/UpgradeModal';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from 'sonner';
import { LazyRender } from '@/components/ui/LazyRender';
import dynamic from 'next/dynamic';
import { cn, formatCurrency } from '@/lib/utils';
import { useExpertModeKeyboard } from '@/hooks/ui/useExpertModeKeyboard';
import { useScenarioStore } from '@/store/scenario-store';
import type { CostSheetSection, CostSheetAnnex, CostSheetRow } from '@/types/cost-sheet';
import type { ValidationError as EngineValidationError } from '@/lib/cost-engine/types';

import { useTranslations } from 'next-intl';
const DarianEditor = dynamic(() => import('./DarianEditor').then(m => ({ default: m.DarianEditor })), { ssr: false });

const CostSheetNarrative = dynamic(() => import('./CostSheetNarrative'), {
  ssr: false,
  loading: () => <div className="animate-pulse bg-muted rounded h-64" />,
});

const ArenaFC = dynamic(() => import('./ArenaFC'), {
  ssr: false,
  loading: () => <div className="animate-pulse bg-muted rounded h-64" />,
});
const CostAnalyticsView = dynamic(() => import('./CostAnalyticsView'), {
  ssr: false,
  loading: () => <div className="flex items-center justify-center h-64"><div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" /></div>,
});

// ── All-Content Consolidated View ──────────────────────────────────
// Section divider colors (matching FlatTable pattern)
const SECTION_BG = ['bg-primary/5', 'bg-violet-500/5', 'bg-warning/5', 'bg-success/5', 'bg-rose-500/5', 'bg-cyan-500/5'];
const SECTION_BORDER = ['border-l-primary/40', 'border-l-violet-500/40', 'border-l-warning/40', 'border-l-success/40', 'border-l-rose-500/40', 'border-l-cyan-500/40'];

function SectionDivider({ label, sectionColorIdx, rowCount, isCollapsed, onToggle, annexTotal, annexPercent }: {
  label: string;
  sectionColorIdx: number;
  rowCount?: number;
  isCollapsed: boolean;
  onToggle: () => void;
  annexTotal?: number;
  annexPercent?: number;
}) {
  return (
    <div
      className={cn(
        'h-8 border-y border-border/30 flex items-center gap-2 px-3 cursor-pointer hover:bg-primary/5 transition-colors',
        SECTION_BG[sectionColorIdx % SECTION_BG.length]
      )}
      onClick={onToggle}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
    >
      <ChevronRight className={cn('w-3.5 h-3.5 text-muted-foreground transition-transform duration-200', !isCollapsed && 'rotate-90')} />
      <div className={cn('w-0.5 h-4 rounded-full border-l-2', SECTION_BORDER[sectionColorIdx % SECTION_BORDER.length])} />
      <span className="text-xs font-black uppercase tracking-[0.15em] text-foreground">{label}</span>
      {rowCount !== undefined && <span className="text-xs text-muted-foreground/70 font-mono ml-2">({rowCount} filas)</span>}
      {annexTotal !== undefined && annexTotal > 0 && (
        <span className="ml-auto flex items-center gap-2">
          <span className="text-xs text-muted-foreground/70 font-mono">Total: <span className="text-primary font-black">{formatCurrency(annexTotal)}</span></span>
          {annexPercent !== undefined && annexPercent > 0 && (
            <span className="text-xs font-black text-primary/70 bg-primary/10 px-1.5 py-0 rounded font-mono">{annexPercent.toFixed(1)}%</span>
          )}
        </span>
      )}
    </div>
  );
};

interface AllContentProps {
  data: any;
  calculatedHeader?: any;
  calculatedValues?: any;
  calculatedAnnexes?: any;
  layoutMode?: any;
  effectiveLayoutMode?: any;
  groupedSections?: any;
  activeSubSectionId?: string;
  setActiveSubSectionId?: (id: string) => void;
  onNavigateToAnnex?: (annexId: string) => void;
  onNavigateToSection?: (rowId: string) => void;
  annexToSectionsMap?: Record<string, { sectionLabel: string; sectionId: string; rowId: string; rowLabel: string }[]>;
  deepValidationErrors?: { rowId: string; message: string; type: string; code: string }[];
}

function AllContentConsolidated({
  data,
  calculatedHeader,
  calculatedValues,
  calculatedAnnexes,
  layoutMode,
  effectiveLayoutMode,
  groupedSections,
  activeSubSectionId,
  setActiveSubSectionId,
  onNavigateToAnnex,
  onNavigateToSection,
  annexToSectionsMap = {},
  deepValidationErrors = []
}: AllContentProps) {
  const t = useTranslations('costSheet');
  const annexes: CostSheetAnnex[] = data?.annexes || [];

  // Build initial collapsed state — Estructura de Costos expanded, rest collapsed
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {
      'consolidated-header': true,
      'consolidated-data': false, // Estructura de Costos starts expanded
      'consolidated-annexes': true, // Anexos container starts collapsed
      'consolidated-signature': true,
    };
    annexes.forEach((a) => {
      initial[`consolidated-annex-${a.id}`] = true; // Individual annexes start collapsed
    });
    return initial;
  });

  // Calculate annex totals and percentages
  const annexTotals = useMemo(() => {
    if (!calculatedAnnexes || calculatedAnnexes.length === 0) return {};

    const totals: Record<string, number> = {};
    let grandTotal = 0;

    // Calculate individual annex totals
    calculatedAnnexes.forEach((annex: CostSheetAnnex) => {
      const total = annex.data?.reduce((sum: number, row: Record<string, string | number | boolean | undefined>) => {
        const val = [row.total, row.amount, row.depreciation_cost, row.price_total, row.importe].find(v => v !== undefined && v !== null);
        return sum + (parseFloat(String(val ?? 0)) || 0);
      }, 0) || 0;
      totals[annex.id] = total;
      grandTotal += total;
    });

    // Calculate percentages
    const percentages: Record<string, number> = {};
    Object.entries(totals).forEach(([id, total]) => {
      percentages[id] = grandTotal > 0 ? (total / grandTotal) * 100 : 0;
    });

    // Total rows across all annexes
    const totalRows = annexes.reduce((acc: number, a: CostSheetAnnex) => acc + (a.data?.length || 0), 0);

    return { totals, percentages, grandTotal, totalRows };
  }, [calculatedAnnexes, annexes]);

  const toggle = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-3 animate-in fade-in slide-in-from-bottom-4 duration-700">
      {/* Compact Title Bar (matching section divider style) */}
      <div className="h-8 border-y border-border/30 flex items-center gap-2 px-3 bg-primary/5 rounded-xl">
        <ZapIcon className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
        <span className="text-xs font-black uppercase tracking-[0.15em] text-foreground">Ficha: Vista Consolidada</span>
        <span className="text-xs text-muted-foreground/70 font-mono ml-1">Exploración Progresiva Asistida</span>
      </div>

      {/* B3: Solo Estructura de Costos — Datos Generales, Anexos y Firma
          se removieron de aquí porque ahora son tabs separados en CostSheetMainTabs.
          Antes esta vista consolidada mostraba todo junto, pero con el sistema
          de tabs (Fase C2) cada sección tiene su propio tab. */}
      <div className="space-y-3">
        {/* ESTRUCTURA DE COSTOS */}
        <div className="border border-border/60 rounded-xl overflow-hidden shadow-sm bg-card">
          <SectionDivider
            label="ESTRUCTURA DE COSTOS"
            sectionColorIdx={1}
            isCollapsed={collapsed['consolidated-data']}
            onToggle={() => toggle('consolidated-data')}
          />
          {!collapsed['consolidated-data'] && (
            <div className="animate-in fade-in slide-in-from-top-2 duration-300">
              {effectiveLayoutMode === 'grid' ? (
                <CostSheetCardView
                  sections={data.sections}
                  groupedSections={groupedSections}
                  calculatedValues={calculatedValues}
                  annexes={data?.annexes || []}
                  activeSubSectionId={activeSubSectionId || 'all'}
                  setActiveSubSectionId={setActiveSubSectionId || (() => {})}
                  hideHeader={true}
                />
              ) : (
                <CostSheetFlatTable
                  sections={data.sections}
                  calculatedValues={calculatedValues}
                  annexes={data?.annexes || []}
                  deepValidationErrors={deepValidationErrors}
                  onNavigateToAnnex={onNavigateToAnnex}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const CostSheetView = () => {
  const isMobile = useIsMobile();
  const hasHydrated = useCostSheetStore((s) => s._hasHydrated);
  const { activeCostSection: activeSection } = useUIStore();

  // C2-C6: Tab principal del Tablero de Costos.
  // Cuando activeSection es 'main' (Tablero Principal) y viewMode es 'expert',
  // se muestran 4 tabs internos: Plantillas / Datos Generales / Estructura / Anexos.
  // El tab activo se sincroniza con activeCostSection para que MobileTabBar también
  // pueda controlarlo (Fase C1).
  const mainTab: CostMainTab = React.useMemo(() => {
    if (activeSection === 'templates') return 'templates';
    // GATE 1.4R.1: 'general' — MobileTabBar navega con este id; antes caía al
    // default y la tab móvil "Datos" renderizaba contenido vacío.
    if (activeSection === 'header' || activeSection === 'general') return 'general';
    if (activeSection === 'annexes' || activeSection === 'all-annexes' || activeSection === 'signature') return 'annexes';
    return 'structure';  // default: 'main', 'all-content', 'expert-content', otros
  }, [activeSection]);

  // Track previous section for "back" navigation from audit
  const [previousSection, setPreviousSection] = React.useState<string>('main');
  React.useEffect(() => {
    if (activeSection !== 'audit') {
      setPreviousSection(activeSection);
    }
  }, [activeSection]);

  // ── Data & Calculations ─────────────────────────────────────────────
  // FIX-RCT-140: Use selector to only re-render when data actually changes
  const data = useCostSheetStore((s) => s.data);
  const {
    calculatedValues,
    calculatedHeader,
    calculatedAnnexes,
    audits,
    validations,
    calculationResult,
    isBlocked,
    deepValidationErrors,
    healthPercent,
    error: calcError,
    status: calcStatus,
    issues: calcIssues,
    certification: calcCertification,
  } = useCostSheetCalculator(data);

  // ── Diagnostic state ────────────────────────────────────────────────
  const calcRowCount = Object.keys(calculatedValues).length;
  const isCalcEmpty = calcRowCount === 0;
  const totalSections = data?.sections?.length || 0;
  const totalRows = data?.sections?.reduce((acc: number, s: any) => acc + (s?.rows?.length || 0), 0);

  // ── Extracted Hooks ─────────────────────────────────────────────────
  const viewState = useCostSheetViewState(data, activeSection);
  const expertState = useExpertModeState();

  // Destructure setViewMode early so it can be passed to useCostSheetActions
  // (which needs it to bridge sidebar-driven section changes to viewMode).
  const { setViewMode } = viewState;

  const {
    confirmation,
    setConfirmation,
    askConfirmation,
    handleSetActiveSection,
    handleSetViewMode,
    handleExportPDF,
    handleExportExcel,
    handleImportJSON,
    handleExportJSON,
    handleSaveToSupabase,
    isSavingCloud,
    handleQuickGenerate,
    quickModeMapping,
    setQuickModeMapping,
    quickModeProducts,
    isQuickModeGenerating,
    setIsQuickModeGenerating,
    isActionsPanelOpen,
    setIsActionsPanelOpen,
    isHelpPanelOpen,
    setIsHelpPanelOpen,
    isSectionsSidebarOpen,
    setIsSectionsSidebarOpen,
    isAnnexesSidebarOpen,
    setIsAnnexesSidebarOpen,
    isExportModalOpen,
    setIsExportModalOpen,
    isUpgradeModalOpen,
    setIsUpgradeModalOpen,
    isPdfGenerating,
    onOpenAnnexes,
    onOpenSections,
    allActions,
    mainActions,
    secondaryActions,
    setCurrentView
  } = useCostSheetActions({
    data,
    calculatedValues,
    calculatedHeader,
    calculatedAnnexes,
    calculationResult,
    isBlocked,
    activeSection,
    setViewMode
  });

  // C2-C6: Handler para cambio de tab principal del Tablero de Costos.
  // Se define aquí (después de handleSetActiveSection) para evitar TDZ.
  const handleMainTabChange = React.useCallback((tab: CostMainTab) => {
    switch (tab) {
      case 'templates': handleSetActiveSection('templates'); break;
      case 'general':   handleSetActiveSection('header'); break;
      case 'annexes':   handleSetActiveSection('all-annexes'); break;
      case 'structure':
      default:          handleSetActiveSection('main'); break;
    }
  }, [handleSetActiveSection]);

  const {
    viewMode,
    isEditing,
    layoutMode,
    setLayoutMode,
    effectiveLayoutMode,
    activeSubSectionId,
    setActiveSubSectionId,
    groupedSections
  } = viewState;

  const { versions, restoreVersion, lastSavedAt, isSaving } = useAutoSave(isEditing && viewMode === 'expert');

  // ── Scenario Store (flat mode only) ───────────────────────────────────
  const isFlatMode = useScenarioStore((s) => s.isFlatMode);

  const isAnnexActive = useMemo(() => {
    return (data?.annexes || []).some(a => a.id === activeSection) || activeSection === 'all-annexes';
  }, [data?.annexes, activeSection]);

  // ── Build annex → section reference map for bidirectional navigation ──
  const annexToSectionsMap = useMemo(() => {
    const map: Record<string, { sectionLabel: string; sectionId: string; rowId: string; rowLabel: string }[]> = {};
    (data?.sections || []).forEach((section: CostSheetSection) => {
      const scanRows = (rows: CostSheetRow[]) => {
        rows.forEach((row: CostSheetRow) => {
          const raw = (row.totalFormula || row.formula || row.vhFormula || '').replace(/^=\s*/, '').trim();
          const m = raw.match(/^(Total)?[Aa]nexo([IVXLC]+)$/i);
          if (m && m[2]) {
            if (!map[m[2]]) map[m[2]] = [];
            map[m[2]].push({ sectionLabel: section.label || '', sectionId: section.id, rowId: row.id, rowLabel: row.label || '' });
          }
          if (row.calculationMethod === 'ANEXO' || row.calculationMethod === 'ANEXO_REF') {
            const ref = row.baseDeCalculoRef || '';
            const rm = ref.match(/^(Total)?[Aa]nexo([IVXLC]+)$/i);
            if (rm && rm[2]) {
              if (!map[rm[2]]) map[rm[2]] = [];
              map[rm[2]].push({ sectionLabel: section.label || '', sectionId: section.id, rowId: row.id, rowLabel: row.label || '' });
            }
          }
          if (row.children?.length) scanRows(row.children);
        });
      };
      scanRows(section.rows || []);
    });
    return map;
  }, [data?.sections]);

  const handleNavigateToAnnex = useCallback((annexId: string) => {
    handleSetActiveSection(annexId);
  }, [handleSetActiveSection]);

  const handleNavigateToSection = useCallback((rowId: string) => {
    handleSetActiveSection('main');
    const section: CostSheetSection | undefined = (data?.sections || []).find((s: CostSheetSection) =>
      s.rows?.some((r: CostSheetRow) => r.id === rowId || r.children?.some((c: CostSheetRow) => c.id === rowId))
    );
    if (section && !expertState.expandedSections.includes(section.id)) {
      expertState.toggleSection(section.id);
    }
    setTimeout(() => {
      const el = document.getElementById(rowId);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 500);
  }, [handleSetActiveSection, data?.sections, expertState]);

  // Back from audit → return to previous section
  const handleGoBackFromAudit = React.useCallback(() => {
    handleSetActiveSection(previousSection || 'main');
  }, [previousSection, handleSetActiveSection]);

  // CP-PLANTILLAS-FASE2 §4: diálogo «Guardar como Plantilla» del editor.
  const [isSaveTemplateDialogOpen, setIsSaveTemplateDialogOpen] = React.useState(false);

  const { expandAllSections, toggleProblems } = expertState;

  useExpertModeKeyboard({
    toggleAllSections: () => expandAllSections(data.sections.map((s: CostSheetSection) => s.id)),
    toggleHelp: () => expertState.setHelpContext('general'),
    toggleProblems: () => toggleProblems(),
    toggleComparison: () => {},
    expandSection: (n: number) => data.sections[n-1] && expertState.toggleSection(data.sections[n-1].id),
    // C2-C: ⌘S = "Guardar Ficha" → PERSISTIR en cost_sheets (no descargar JSON)
    save: handleSaveToSupabase,
    closePanels: () => {},
    showShortcuts: () => {
      toast.info('Atajos de Teclado', {
        description: (
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs font-mono">
            <span>Alt+E</span><span>Expandir Todo</span>
            <span>Alt+P</span><span>Problemas</span>
            <span>Alt+H</span><span>Ayuda</span>
            <span>Alt+1-9</span><span>Ir a Sección</span>
            <span>Cmd+S</span><span>Guardar</span>
          </div>
        ),
        duration: 5000,
      });
    }
  }, viewMode === 'expert' && isEditing);

  // ── Loading Skeleton ────────────────────────────────────────────────
  // Show loading while Zustand persist rehydrates from localStorage.
  // Without this check, the view renders with the reinicioTemplate default
  // during hydration, showing a blank/wrong state before the real data loads.

  // FIX-TABLERO-PRINCIPAL (2026-07-04): cuando activeSection === 'cost-analytics',
  // renderizamos el Centro de Análisis directamente sin requerir una ficha de
  // costo cargada. El Centro de Análisis es una vista independiente que carga
  // sus propios datos desde la tabla products + product_cost_sheets.
  if (activeSection === 'cost-analytics') {
    // GATE 1.4R.1 (mandato §5): la vista de análisis conserva SU barra de
    // segundo nivel — el usuario siempre puede salir hacia el resto del módulo.
    return (
      <div className="h-[calc(100vh-80px)]">
        <CostSheetModuleNav
          activeSection={activeSection}
          onNavigate={handleSetActiveSection}
        />
        <CostAnalyticsView />
      </div>
    );
  }

  if (!hasHydrated || !data || !data.header || !data.annexes || !data.sections) {
    // F4 (IA-F09): label de splash alineado al nombre vigente del módulo.
    // "Tablero Principal" fue retirado por GATE 1.4R.1 (hoy: tab "Experto");
    // el splash nombraba una vista que ya no existe en la arquitectura.
    return <ViewLoadingSplash label="Fichas de Costo" showTips />;
  }

  return (
    <div className="relative min-h-screen pb-40">
      {/* ── GATE 1.4R.1: Navegación de segundo nivel del módulo (mandato §5).
          Siempre visible: Generar / Experto / Generación Masiva / Análisis /
          Arena FC. Con ficha abierta añade la fila [Modo ▼] + zona de Acciones
          (Guardar Ficha · Importar JSON · Exportar Excel · Exportar PDF).
          Reutiliza handlers existentes de useCostSheetActions (§21). ── */}
      <div className="mt-4 w-full flex justify-center">
        <div className="w-full max-w-6xl">
          <CostSheetModuleNav
            activeSection={activeSection}
            onNavigate={handleSetActiveSection}
            fichaContext={{
              viewMode,
              setViewMode: handleSetViewMode,
              // C2-C: "Guardar Ficha" persiste en Supabase (ya no descarga JSON)
              onSave: handleSaveToSupabase,
              onImport: handleImportJSON,
              onExportExcel: handleExportExcel,
              onExportPdf: () => setIsExportModalOpen(true),
              onExportJson: handleExportJSON,
              // CP-PLANTILLAS-FASE2 §4: modelo reutilizable en el Explorador —
              // tercera operación, distinta de Guardar Ficha y Exportar JSON.
              onSaveAsTemplate: () => setIsSaveTemplateDialogOpen(true),
              isSaving: isSavingCloud,
            }}
          />
        </div>
      </div>

      {/* ── Estado del cálculo (MISIÓN 001 §12): siempre visible, en lenguaje claro ── */}
      <CostCalculationStatusBar
        status={calcStatus}
        issues={calcIssues}
        certification={calcCertification}
      />

      {/* ── Diagnostic Banner (visible when calculation has issues) ── */}
      {(isCalcEmpty || calcError) && totalRows > 0 && process.env.NODE_ENV !== 'production' && (
        <div className={cn(
          "mx-2 mt-2 px-3 py-2 rounded-xl border text-xs font-mono space-y-0.5",
          calcError
            ? "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/50 text-destructive dark:text-red-300"
            : "bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-700 dark:text-amber-300"
        )}>
          <div className="font-bold uppercase tracking-widest text-xs">
            {calcError ? "Error de Cálculo" : "Cálculo Pendiente"}
          </div>
          <div>Store: hydrated={String(hasHydrated)} | Secciones={totalSections} | Filas={totalRows}</div>
          <div>calculatedValues: {calcRowCount} filas{calcError ? ` | Error: ${calcError.message}` : ''}</div>
          <div className="opacity-60">Si persiste, haz clic en el menú lateral → "Reinicio"</div>
        </div>
      )}

      {/* C2-C6: Sistema de tabs del Tablero Principal de Costos.
          Reemplaza la navegación dispersa anterior por 4 tabs claros:
            1. Explorador de Plantillas (mover aquí desde menú izquierdo)
            2. Datos Generales (antes sección 'header')
            3. Estructura de Costos (antes 'main')
            4. Anexos (combina 'all-annexes' + 'signature' — firmas aquí también)
          Solo se muestra en modo experto + isEditing.
          B2: NO se muestra cuando activeSection === 'gen-easy' (esa es una vista separada).
          B3: NO se muestra para 'arena-fc', 'massive-gen', 'steel-calculator', 'ai-chat' (vistas separadas).
          FIX-TABLERO-PRINCIPAL (2026-07-04): NO se muestra para 'cost-analytics'
          (Tablero Principal es una vista dedicada, no muestra tabs de ficha de costo). */}
      {viewMode === 'expert' && isEditing && !['gen-easy', 'arena-fc', 'massive-gen', 'steel-calculator', 'ai-chat', 'audit', 'cost-analytics'].includes(activeSection) && (
        <div className="mt-4 w-full flex justify-center">
          <div className="w-full max-w-6xl">
            {/* MISIÓN FICHAS DE COSTO §2: identificación PERMANENTE de la ficha
                activa — visible al navegar por Datos Generales / Estructura /
                Anexos (como identificar el libro activo en Excel). */}
            <CostSheetFichaIdBar />
            <CostSheetMainTabs
              activeTab={mainTab}
              onTabChange={handleMainTabChange}
              annexCount={(data?.annexes || []).length}
            />
          </div>
        </div>
      )}

      {isEditing ? (
        <div className="animate-in fade-in duration-700 space-y-6">

          {viewMode === 'expert' && (
            <>
                <div className="mt-4 w-full flex justify-center">
                    <div className="w-full max-w-6xl">
                    {activeSection === 'kpis' && (
                         <div className="animate-in zoom-in-95 duration-500 py-8">
                            <CostSheetSummary />
                        </div>
                    )}

                    {(activeSection === 'header' || activeSection === 'general') && (
                        // GATE 1.4R.1: 'general' — id que emite MobileTabBar para la
                        // tab Datos Generales; antes no matcheaba ninguna rama.
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <CostSheetHeaderEditor header={data?.header || {}} calculatedHeader={calculatedHeader} />
                        </div>
                    )}

                    {(activeSection === 'all-content' || activeSection === 'expert-content' || activeSection === 'main') && (
                        <div className="space-y-4">
                            {/* B4: CostSheetNav (Exportar PDF / Opciones / Tarjeta / Tabla)
                                movido DENTRO del tab Estructura de Costos.
                                Antes estaba afuera (encima de los tabs), lo que era confuso.
                                Ahora pertenece al contenido del tab activo. */}
                            <CostSheetNav
                                navItems={[]}
                                annexes={data?.annexes || []}
                                activeSection={activeSection}
                                setActiveSection={handleSetActiveSection}
                                viewMode={viewMode}
                                setViewMode={handleSetViewMode}
                                layoutMode={layoutMode}
                                setLayoutMode={setLayoutMode}
                                onOpenActions={() => setIsActionsPanelOpen(true)}
                                onImport={handleImportJSON}
                                onSave={handleExportJSON}
                                onExportExcel={handleExportExcel}
                                onExportPdf={() => setIsExportModalOpen(true)}
                                lastSavedAt={lastSavedAt}
                                isSaving={isSaving}
                                versions={versions}
                                onRestoreVersion={restoreVersion}
                            />
                            <AllContentConsolidated
                                data={data}
                                calculatedHeader={calculatedHeader}
                                calculatedValues={calculatedValues}
                                calculatedAnnexes={calculatedAnnexes}
                                layoutMode={layoutMode}
                                effectiveLayoutMode={effectiveLayoutMode}
                                groupedSections={groupedSections}
                                activeSubSectionId={activeSubSectionId}
                                setActiveSubSectionId={setActiveSubSectionId}
                                onNavigateToAnnex={handleNavigateToAnnex}
                                onNavigateToSection={handleNavigateToSection}
                                annexToSectionsMap={annexToSectionsMap}
                                deepValidationErrors={deepValidationErrors}
                            />
                        </div>
                    )}

                    {isAnnexActive && (activeSection !== 'all-content' && activeSection !== 'expert-content' && activeSection !== 'main') && (
                        <div className="space-y-24">
                            {activeSection === 'all-annexes' ? (
                                <>
                                  {/* C6: Anexos expandidos con más espacio entre ellos (space-y-24 era space-y-12).
                                      El usuario reportó que "se ven muy pegados". */}
                                  {(data?.annexes || []).map((annex: CostSheetAnnex) => (
                                      <LazyRender key={annex.id}>
                                          <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
                                              <div className="flex items-center gap-4 px-6 py-5 bg-card rounded-2xl border border-border shadow-sm border-l-4 border-l-primary">
                                                  <h3 className="text-xl font-black uppercase tracking-tighter italic text-foreground">Anexo {annex.id}: {annex.title}</h3>
                                              </div>
                                              <CostSheetAnnexEditor
                                                  activeAnnexId={annex.id}
                                                  layoutMode={layoutMode}
                                                  calculatedAnnexes={calculatedAnnexes}
                                                  onNavigateToSection={handleNavigateToSection}
                                                  referencingSections={annexToSectionsMap[annex.id] || []}
                                              />
                                          </div>
                                      </LazyRender>
                                  ))}
                                  {/* C6: Firmas también en tab Anexos — el usuario pidió
                                      "aquí en anexos deja las Firmas también" para centralizar
                                      la documentación de la ficha. */}
                                  <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500 pt-12 border-t-2 border-dashed border-border">
                                      <div className="flex items-center gap-4 px-6 py-5 bg-primary/5 rounded-2xl border border-primary/20 border-l-4 border-l-primary">
                                          <h3 className="text-xl font-black uppercase tracking-tighter italic text-primary">Firmas y Sellos</h3>
                                      </div>
                                      <CostSheetSignatureEditor />
                                  </div>
                                </>
                            ) : (
                                <CostSheetAnnexEditor
                                    activeAnnexId={activeSection}
                                    layoutMode={layoutMode}
                                    calculatedAnnexes={calculatedAnnexes}
                                    onNavigateToSection={handleNavigateToSection}
                                    referencingSections={annexToSectionsMap[activeSection] || []}
                                />
                            )}
                        </div>
                    )}

                    {/* C6: signature section sigue disponible individualmente por si
                        el sidebar u otra vista lo referencia directamente. */}
                    {activeSection === 'signature' && <CostSheetSignatureEditor />}
                    {activeSection === 'audit' && (
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <CostSheetAuditView
                                data={data}
                                calculatedValues={calculatedValues}
                                calculatedHeader={calculatedHeader}
                                audits={audits}
                                validations={validations}
                                deepValidationErrors={deepValidationErrors}
                            />
                        </div>
                    )}
                    {activeSection === "ai-chat" && (
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 min-h-[600px] flex flex-col">
                             <div className="flex-1">
                                <DarianEditor sheetData={data} isFullView={true} onSectionChange={handleSetActiveSection} />
                             </div>
                        </div>
                    )}
                    {activeSection === "templates" && (
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <CostSheetTemplateExplorer />
                        </div>
                    )}
                    {activeSection === "arena-fc" && (
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <ArenaFC />
                        </div>
                    )}
                    {activeSection === "cost-analytics" && (
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 h-[calc(100vh-200px)]">
                            <CostAnalyticsView />
                        </div>
                    )}
                    {/* MISIÓN FICHAS DE COSTO §1: 'massive-gen' ya no tiene tab
                        propio — se resuelve como Generar (GenEasyView) con la
                        pestaña interna «Generación Masiva» activa. Deep-links y
                        acciones de la paleta/panel siguen llegando aquí. */}
                    {activeSection === 'massive-gen' && (
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                             <GenEasyView
                                quickModeProducts={quickModeProducts || undefined}
                                quickModeMapping={quickModeMapping}
                                initialTab="masiva"
                                onGenerate={handleQuickGenerate}
                                onMappingChange={setQuickModeMapping}
                            />
                        </div>
                    )}
                    {/* B4: "Generar fácil" — vista con 2 tabs (Rápida / Experta).
                        Reemplaza al grupo "Generación" del sidebar. */}
                    {activeSection === 'gen-easy' && (
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <GenEasyView
                                quickModeProducts={quickModeProducts || undefined}
                                quickModeMapping={quickModeMapping}
                                onGenerate={handleQuickGenerate}
                                onMappingChange={setQuickModeMapping}
                            />
                        </div>
                    )}
                    {activeSection === 'steel-calculator' && (
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <SteelStructureCalculator />
                        </div>
                    )}
                    </div>
                </div>
            </>
          )}

          {viewMode === 'assisted' && (
              <CostSheetWizard
                data={data}
                calculatedValues={calculatedValues}
                calculatedHeader={calculatedHeader}
                calculatedAnnexes={calculatedAnnexes}
                validations={validations}
                deepValidationErrors={deepValidationErrors}
                healthPercent={healthPercent}
              />
          )}

          {viewMode === 'reading' && (
               <CostSheetNarrative
                 data={data}
                 calculatedValues={calculatedValues}
                 calculatedHeader={calculatedHeader}
               />
          )}

          {viewMode === 'quick' && ( isQuickModeGenerating ? ( <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-5xl mx-auto"> <div className="mb-4 flex justify-start"> <Button variant="ghost" size="sm" onClick={() => setIsQuickModeGenerating(false)} className="rounded-xl font-bold uppercase tracking-widest text-xs text-muted-foreground hover:text-primary"> <ArrowLeft className="w-3.5 h-3.5 mr-2" /> Volver a Lista </Button> </div> <CostSheetMassiveGenerator isSection={true} initialProducts={quickModeProducts || undefined} initialMapping={quickModeMapping} onClose={() => setIsQuickModeGenerating(false)} autoStart={true} isQuickAction={true} /> </div> ) : (
              <CostSheetQuickMode onGenerate={handleQuickGenerate} mapping={quickModeMapping} onMappingChange={setQuickModeMapping} /> )
          )}

          {/* FC-VISTAZO (misión 2026-11-13): «Vistazo» ahora renderiza una vista
              previa REAL del documento exportable — genera el PDF con el MISMO
              motor que «Exportar PDF» (generateCostSheetPDF) y lo presenta en
              iframe. Antes: viewMode 'preview' sin rama de render (dead-end) y
              CostSheetPreview HTML inalcanzable (isEditing nunca era false). */}
          {viewMode === 'preview' && (
            <CostSheetPdfPreview
              data={data}
              calculatedValues={calculatedValues}
              calculatedHeader={calculatedHeader}
              calculatedAnnexes={calculatedAnnexes}
              calculationResult={calculationResult}
              onOpenExportModal={() => setIsExportModalOpen(true)}
              onBackToEditor={() => handleSetViewMode('expert')}
            />
          )}
        </div>
      ) : (
        // FC-VISTAZO: la antigua rama `!isEditing` era código muerto
        // inalcanzable (isEditing nunca pasaba a false — su único setter vivía
        // dentro de esta propia rama). Se reemplaza por el mismo panel de
        // Vistazo del motor PDF: si alguna fuente externa pusiera isEditing a
        // false, «Vistazo» sigue funcionando (defensa en profundidad).
        <CostSheetPdfPreview
          data={data}
          calculatedValues={calculatedValues}
          calculatedHeader={calculatedHeader}
          calculatedAnnexes={calculatedAnnexes}
          calculationResult={calculationResult}
          onOpenExportModal={() => setIsExportModalOpen(true)}
          onBackToEditor={() => handleSetViewMode('expert')}
        />
      )}

      <CostSheetExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        onExport={handleExportPDF}
        annexes={(data?.annexes || []).map((a: CostSheetAnnex) => ({ id: a.id, title: a.title }))}
      />
      {/* CP-PLANTILLAS-FASE2 §4: Guardar como Plantilla (privada en COSTPRO o
          pública para admins) — diálogo unificado con el Explorador. */}
      <CostSheetSaveAsTemplateDialog
        open={isSaveTemplateDialogOpen}
        onOpenChange={setIsSaveTemplateDialogOpen}
        defaultDestination="private"
      />
      <PdfExportOverlay isVisible={isPdfGenerating} />
      <UpgradeModal isOpen={isUpgradeModalOpen} onClose={() => setIsUpgradeModalOpen(false)} action="exportar" />
      {/* P3-3: Migrado de <BaseModal> manual a <ConfirmDialog> unificado.
          Mismo state `confirmation` pero menos JSX y mejor consistencia visual. */}
      <ConfirmDialog
        open={confirmation.isOpen}
        title={confirmation.title}
        message={confirmation.message}
        variant={confirmation.variant === 'destructive' ? 'destructive' : 'default'}
        confirmLabel="Confirmar"
        cancelLabel="Cancelar"
        onConfirm={() => {
          confirmation.onConfirm();
          setConfirmation({ ...confirmation, isOpen: false });
        }}
        onCancel={() => setConfirmation({ ...confirmation, isOpen: false })}
      />

      <CostSheetProblemsPanel
        problems={deepValidationErrors.map((e: EngineValidationError) => ({ ...e, sectionLabel: (data.sections as CostSheetSection[]).find(s => s.rows.some((r: CostSheetRow) => r.id === e.rowId || (r.children && r.children.some((c: CostSheetRow) => c.id === e.rowId))))?.label }))}
        calculatedValues={calculatedValues}
        isAuditView={activeSection === 'audit'}
        onGoTo={(rowId: string) => { handleSetActiveSection('main'); const section: CostSheetSection | undefined = (data.sections as CostSheetSection[]).find(s => s.rows.some((r: CostSheetRow) => r.id === rowId || (r.children && r.children.some((c: CostSheetRow) => c.id === rowId)))); if (section && !expertState.expandedSections.includes(section.id)) expertState.toggleSection(section.id); setTimeout(() => { const el = document.getElementById(rowId); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 500); }}
        onGoToAudit={() => handleSetActiveSection('audit')}
        onGoBack={handleGoBackFromAudit}
      />
    </div>
  );
};

export default CostSheetView;
