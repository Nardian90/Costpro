'use client';

import React, { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import {
  Zap, PenTool, Layers, Swords,
  Save, Upload, FileSpreadsheet, FileText, FileJson, LayoutTemplate,
} from 'lucide-react';

import { CostSheetModeDropdown, CostSheetViewMode } from './CostSheetModeDropdown';

/**
 * GATE 1.4R.1 — NAVEGACIÓN DE SEGUNDO NIVEL DEL MÓDULO FICHAS DE COSTO
 * (mandato §4-§7, §15, §16, §20, §25)
 *
 * Reemplaza la navegación implícita del módulo por una barra SIEMPRE visible:
 *
 *   Fichas de Costo
 *   ├── Generar            → gen-easy      (generación rápida Y masiva)
 *   ├── Experto            → main          (ex "Tablero Principal": Plantillas /
 *   │                                        Datos Generales / Estructura / Anexos)
 *   └── Arena FC           → arena-fc      (beta)
 *
 * MISIÓN FICHAS DE COSTO 2026-12-01 §1: el tab independiente «Masiva» se
 * RETIRA del rail — su funcionalidad está incorporada dentro de «Generar»
 * (GenEasyView ya contiene la pestaña interna «Generación Masiva» con el
 * CostSheetMassiveGenerator íntegro). El id de sección 'massive-gen'
 * sigue RESUELTO (deep-links /?view=cost-sheets&tab=massive-gen, paleta de
 * comandos y el panel de acciones siguen funcionando): moduleTabForCostSection
 * lo mapea a 'gen-easy' y CostSheetView renderiza GenEasyView con la pestaña
 * masiva activa. RETIRAR EL TAB, NO LA FUNCIONALIDAD.
 *
 * CAMBIO 7 (HOME/SALES/PERFORMANCE DEFAULTS): el tab "Análisis" (cost-analytics)
 * se RETIRA de este rail — era un SEGUNDO acceso al análisis que ya tiene
 * entrada canónica en el menú: Inicio → Análisis → Análisis de datos
 * (route: cost-sheets + tab cost-analytics). RETIRAR EL ACCESO DUPLICADO, NO
 * LA FUNCIONALIDAD: CostSheetView sigue renderizando cost-analytics y los
 * deep-links /?view=cost-sheets&tab=cost-analytics siguen funcionando.
 *
 * CONTEXTO DE FICHA ABIERTA (scope Experto): segunda fila con el control
 * [Modo ▼] y la ZONA DE ACCIONES
 * [Guardar Ficha][Exportar JSON][Importar JSON][Exportar Excel][Exportar PDF].
 * C2-C: "Guardar Ficha" persiste en Supabase; "Exportar JSON" descarga un
 * archivo local — operaciones separadas y honestas (mandato C2 §15-§18).
 *
 * REUTILIZACIÓN (mandato §21): este componente NO duplica lógica — solo navega
 * (setActiveCostSection) y dispara handlers existentes de useCostSheetActions.
 * Es código nuevo porque esa capacidad NO tenía mecanismo de acceso (GATE 1:
 * el dropdown de modos era código muerto y no existía barra de módulo).
 *
 * Mobile-first: tabs con scroll horizontal, targets ≥44px, sin labels truncados.
 *
 * MISIÓN ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-PILOT-001 (solo presentación):
 * 1. Tab activo SIEMPRE a la vista — scrollIntoView('nearest') al cambiar la
 *    sección activa (deep-links /?tab=arena-fc llegaban con el tab activo
 *    fuera del scrollport en móvil). No cambia lógica de navegación.
 * 2. Compacción proporcional del rail (<sm) — px y tracking reducidos para
 *    minimizar el desplazamiento necesario; labels completos, sin recortes.
 * 3. Indicador de desplazamiento (gradiente + leyenda) SOLO en la banda
 *    donde queda overflow real medido (antes: 88px @360 ocultos sin ninguna
 *    indicación; scrollbar oculto a propósito).
 * 4. Fila de Modo + Acciones de la ficha: flex-wrap — ANTES 6 de 7 controles
 *    quedaban ocultos tras scroll horizontal sin indicación @360 (1 visible)
 *    y 2 de 7 incluso @1920; AHORA todos visibles en todas las anchuras
 *    (envuelven a filas adicionales en lugar de esconderse). Misma altura de
 *    target (≥44px), mismas acciones, cero lógica nueva.
 */

export interface CostSheetModuleTab {
  id: string;
  label: string;
  ariaLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  isBeta?: boolean;
}

const MODULE_TABS: CostSheetModuleTab[] = [
  { id: 'gen-easy', label: 'Generar', ariaLabel: 'Generar fichas: generación rápida o masiva', icon: Zap },
  { id: 'main', label: 'Experto', ariaLabel: 'Experto: espacio completo de trabajo de la ficha (Plantillas, Datos Generales, Estructura de Costos y Anexos)', icon: PenTool },
  // MISIÓN FICHAS DE COSTO §1: 'massive-gen' retirado del rail — la
  // generación masiva vive dentro de «Generar» (GenEasyView → pestaña
  // interna «Generación Masiva»). Deep-links a 'massive-gen' siguen
  // funcionando (ver moduleTabForCostSection + CostSheetView).
  // CAMBIO 7: 'cost-analytics' retirado del rail — acceso canónico único vía
  // menú ANÁLISIS → "Análisis de datos" (ver doc header).
  { id: 'arena-fc', label: 'Arena FC', ariaLabel: 'Arena FC: comparar fichas de costo lado a lado (beta)', icon: Swords, isBeta: true },
];

/** Secciones que NO están dentro del espacio de trabajo de una ficha (Experto). */
const NON_FICHA_SECTIONS = new Set([
  'gen-easy', 'gen-quick', 'gen-expert', // Generar (+ legacy)
  'massive-gen',                          // Generación Masiva
  'cost-analytics',                       // Análisis de Fichas
  'arena-fc',                             // Arena FC
  'steel-calculator',                     // herramienta contextual
]);

/**
 * Mapea una sección técnica del módulo al tab de segundo nivel que la contiene.
 * Exportado para que MobileTabBar comparta la MISMA arquitectura (mandato §25:
 "no crear una IA diferente").
 */
export function moduleTabForCostSection(activeSection: string): string {
  // MISIÓN FICHAS DE COSTO §1: 'massive-gen' se consolida dentro de
  // 'gen-easy' — el tab Masiva ya no existe como rail independiente.
  if (activeSection === 'massive-gen') return 'gen-easy';
  if (NON_FICHA_SECTIONS.has(activeSection)) return activeSection;
  // Todo lo demás pertenece al espacio Experto (main, templates, header,
  // general, all-content, all-annexes, annex-*, signature, kpis, audit,
  // ai-chat, view-assisted, view-reading…).
  return 'main';
}

interface CostSheetModuleNavProps {
  activeSection: string;
  onNavigate: (section: string) => void;
  /** Contexto de ficha abierta (solo se muestra dentro del scope Experto). */
  fichaContext?: {
    viewMode: CostSheetViewMode;
    setViewMode: (mode: CostSheetViewMode) => void;
    /** C2-C: persiste la ficha en cost_sheets (Supabase). */
    onSave: () => void;
    onImport: () => void;
    onExportExcel: () => void;
    onExportPdf: () => void;
    /** C2-C: descarga la ficha como archivo JSON (independiente de Guardar). */
    onExportJson?: () => void;
    /** CP-PLANTILLAS-FASE2 §4: abre el diálogo «Guardar como Plantilla»
     *  (modelo reutilizable en el Explorador — distinto de GUARDAR FICHA). */
    onSaveAsTemplate?: () => void;
    /** Estado de la PERSISTENCIA real (no del autosave local). */
    isSaving?: boolean;
  };
}

export function CostSheetModuleNav({
  activeSection,
  onNavigate,
  fichaContext,
}: CostSheetModuleNavProps) {
  const activeTab = moduleTabForCostSection(activeSection);
  const showFichaBar = !!fichaContext && !NON_FICHA_SECTIONS.has(activeSection);
  const activeTabRef = useRef<HTMLButtonElement | null>(null);

  // Piloto responsive FCST-001: mantener el tab activo visible dentro del
  // rail con scroll horizontal. 'nearest' desplaza lo mínimo imprescindible
  // y no toca el scroll de la página; solo actúa sobre el contenedor del rail.
  useEffect(() => {
    activeTabRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTab]);

  return (
    <div className="w-full max-w-6xl mx-auto px-2 sm:px-0">
      {/* ── Nivel 2: tabs del módulo ─────────────────────────────────── */}
      <div className="relative">
        <div
          className="flex overflow-x-auto border-b border-border bg-card rounded-t-xl"
          role="tablist"
          aria-label="Secciones del módulo Fichas de Costo"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {MODULE_TABS.map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={isActive ? activeTabRef : undefined}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={tab.ariaLabel}
                onClick={() => onNavigate(tab.id)}
                className={cn(
                  "flex items-center justify-center gap-1 py-3 px-2 sm:gap-1.5 sm:px-4 text-xs font-black uppercase tracking-wide sm:tracking-widest transition-colors border-b-2 -mb-px whitespace-nowrap min-h-[44px] flex-1",
                  isActive
                    ? "border-primary text-primary bg-primary/5"
                    : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/30"
                )}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
                {tab.isBeta && (
                  <span className="text-[9px] font-black uppercase tracking-widest px-0.5 rounded-md bg-primary/15 text-primary">Beta</span>
                )}
              </button>
            );
          })}
        </div>
        {/* Piloto responsive FCST-001: indicador de desplazamiento (gradiente
            + leyenda) SOLO en la banda con overflow real medido (<390px:
            min-content del rail ≈ 346px vs 310px útiles @360; desde 390px cabe).
            Antes el rail ocultaba 88px @360 / 50px @390 sin indicación. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 top-0 hidden h-[44px] w-8 bg-gradient-to-l from-card to-transparent max-[389px]:block"
        />
        <div
          aria-hidden="true"
          className="hidden max-[389px]:flex items-center justify-end gap-1 px-2 py-1 bg-card text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70"
        >
          <span>↔ Desliza para ver las secciones</span>
        </div>
      </div>

      {/* ── Contexto de ficha abierta: Modo + Acciones (mandato §15/§16) ──
          Piloto responsive FCST-001: flex-wrap en lugar de scroll oculto —
          antes 6/7 controles quedaban fuera de vista @360 (1 visible) y 2/7
          incluso @1920 sin ninguna indicación; ahora todos envuelven a filas
          adicionales y quedan visibles en todas las anchuras. */}
      {showFichaBar && fichaContext && (
        <div
          className="flex flex-wrap items-center gap-1.5 sm:gap-3 px-1 py-2 bg-card/60 border-b border-border/60"
          aria-label="Modo y acciones de la ficha"
        >
          <CostSheetModeDropdown
            viewMode={fichaContext.viewMode}
            setViewMode={fichaContext.setViewMode}
          />

          <div className="w-px h-6 bg-border/60 shrink-0" aria-hidden="true" />

          {/* ZONA DE ACCIONES — C2-C: Guardar ≠ Exportar JSON (mandato §15-§18).
              CP-PLANTILLAS-FASE2 §4: tres procesos inequívocos —
              GUARDAR FICHA (cost_sheets) · GUARDAR COMO PLANTILLA
              (Explorador de Plantillas) · EXPORTAR JSON (archivo local). */}
          <button
            type="button"
            onClick={fichaContext.onSave}
            disabled={fichaContext.isSaving}
            className="flex items-center gap-1.5 px-2.5 sm:px-3 h-11 min-h-[44px] rounded-xl shrink-0 active:scale-[0.98] transition-all text-xs font-black uppercase tracking-widest bg-primary/10 text-primary hover:bg-primary/15 border border-primary/20 disabled:opacity-60 disabled:cursor-not-allowed"
            aria-label="Guardar ficha: persiste la ficha actual en tu librería (Supabase)"
          >
            <Save className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{fichaContext.isSaving ? 'Guardando…' : 'Guardar Ficha'}</span>
          </button>

          {fichaContext.onSaveAsTemplate && (
            <button
              type="button"
              onClick={fichaContext.onSaveAsTemplate}
              className="flex items-center gap-1.5 px-3 h-11 min-h-[44px] rounded-xl shrink-0 active:scale-[0.98] transition-all text-xs font-black uppercase tracking-widest bg-primary/10 text-primary hover:bg-primary/15 border border-primary/20"
              aria-label="Guardar como Plantilla: guarda la ficha actual como modelo reutilizable en el Explorador de Plantillas"
            >
              <LayoutTemplate className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Guardar como Plantilla</span>
            </button>
          )}

          <button
            type="button"
            onClick={fichaContext.onExportJson}
            className="flex items-center gap-1.5 px-3 h-11 min-h-[44px] rounded-xl shrink-0 active:scale-[0.98] transition-all text-xs font-black uppercase tracking-widest text-foreground/80 hover:text-foreground hover:bg-muted/50 border border-border/60"
            aria-label="Exportar JSON: descarga la ficha actual como archivo local"
          >
            <FileJson className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Exportar JSON</span>
          </button>

          <button
            type="button"
            onClick={fichaContext.onImport}
            className="flex items-center gap-1.5 px-3 h-11 min-h-[44px] rounded-xl shrink-0 active:scale-[0.98] transition-all text-xs font-black uppercase tracking-widest text-foreground/80 hover:text-foreground hover:bg-muted/50 border border-border/60"
            aria-label="Importar JSON: carga un archivo JSON de una ficha existente"
          >
            <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Importar JSON</span>
          </button>

          <button
            type="button"
            onClick={fichaContext.onExportExcel}
            className="flex items-center gap-1.5 px-3 h-11 min-h-[44px] rounded-xl shrink-0 active:scale-[0.98] transition-all text-xs font-black uppercase tracking-widest text-foreground/80 hover:text-foreground hover:bg-muted/50 border border-border/60"
            aria-label="Exportar ficha a Excel"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Exportar Excel</span>
          </button>

          <button
            type="button"
            onClick={fichaContext.onExportPdf}
            className="flex items-center gap-1.5 px-3 h-11 min-h-[44px] rounded-xl shrink-0 active:scale-[0.98] transition-all text-xs font-black uppercase tracking-widest text-foreground/80 hover:text-foreground hover:bg-muted/50 border border-border/60"
            aria-label="Exportar ficha a PDF"
          >
            <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Exportar PDF</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default CostSheetModuleNav;
