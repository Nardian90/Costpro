'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import { FolderOpen, FileText, LayoutGrid, Paperclip, ChevronLeft, ChevronRight } from 'lucide-react';

import { useTranslations } from 'next-intl';
/**
 * C2-C6: Sistema de tabs para Tablero Principal del módulo COSTOS.
 *
 * Reemplaza la navegación dispersa anterior (kpis, header, main, all-annexes,
 * signature como secciones separadas) por 4 tabs claros alineados al flujo de
 * trabajo del usuario:
 *
 *   1. Explorador de Plantillas — elegir template base (antes en menú izquierdo)
 *   2. Datos Generales         — header de la ficha (antes sección 'header')
 *   3. Estructura de Costos    — secciones + filas + cálculos (antes 'main')
 *   4. Anexos                  — anexos expandidos + firmas (combina 'all-annexes' + 'signature')
 *
 * Mobile-first elderly:
 *   - Mínimo 44px de alto (min-h-[44px])
 *   - Texto text-xs (12px) mínimo
 *   - role="tab" + aria-selected para lectores de pantalla
 *   - Scroll horizontal en mobile si no caben
 *   - Indicador visual claro del tab activo (border-primary + bg-primary/5)
 *
 * MISIÓN ADNEGOCIO-RESPONSIVE-FICHAS-COSTO-TABS-PILOT-001 (2026-12-15):
 * Cambios de presentación exclusivamente (mismo estado, handlers, labels,
 * iconos, badge, roles ARIA y sticky behavior):
 *   1. Escritorio (≥sm): `flex-wrap` — en la banda 640–1023px el contenedor
 *      útil (p. ej. 462px @768 con el sidebar de escritorio) es menor que el
 *      mínimo de los 4 tabs (601px medidos); antes `overflow-hidden` CLIPEABA
 *      la tab «Anexos» (139px inaccesibles). Ahora los tabs envuelven a una
 *      segunda fila cuando no caben; a ≥1024px y en 740×360 sigue una fila.
 *   2. Móvil (<sm): indicadores de desplazamiento (chevron + gradiente,
 *      pointer-events-none) que aparecen SOLO cuando hay contenido real fuera
 *      del scrollport en cada dirección (medición directa, sin ResizeObserver).
 *      Sustituyen la affordance que antes no existía (scrollbar oculto por CSS).
 *   3. Móvil (<sm): la tab activa se revela automáticamente al cambiar
 *      `activeTab` — `scrollIntoView({ block: 'nearest', inline: 'nearest' })`
 *      desplaza únicamente el rail horizontal (block:'nearest' no altera el
 *      scroll vertical de la página), con guard opcional para jsdom/SSR.
 */

export type CostMainTab = 'templates' | 'general' | 'structure' | 'annexes';

interface CostSheetMainTabsProps {
  activeTab: CostMainTab;
  onTabChange: (tab: CostMainTab) => void;
  /** Número de anexos para mostrar badge informativo en el tab Anexos */
  annexCount?: number;
}

const TABS: { id: CostMainTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'templates', label: 'Plantillas', icon: FolderOpen },
  { id: 'general', label: 'Datos Generales', icon: FileText },
  { id: 'structure', label: 'Estructura de Costos', icon: LayoutGrid },
  { id: 'annexes', label: 'Anexos', icon: Paperclip },
];

const TABLIST_ARIA_LABEL = 'Secciones del Tablero Principal de Costos';

export function CostSheetMainTabs({ activeTab, onTabChange, annexCount = 0 }: CostSheetMainTabsProps) {
  const t = useTranslations('costSheet');

  // ── Indicadores de desplazamiento (móvil): estado medido, no supuesto ──
  // jsdom no implementa layout → scrollWidth/clientWidth = 0 → sin indicadores
  // en unit tests y SSR; en el navegador real se calibran tras cada render,
  // scroll, resize y cambio de tab.
  const railRef = React.useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = React.useState(false);
  const [canScrollRight, setCanScrollRight] = React.useState(false);

  const updateScrollState = React.useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(maxScroll - el.scrollLeft > 1);
  }, []);

  // Revelar la tab activa (solo rail horizontal) + calibrar indicadores.
  // scrollIntoView con block:'nearest' no mueve el scroll vertical de la
  // página; el guard `?.` evita crasheos en entornos sin implementación (jsdom).
  React.useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const activeBtn = el.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    updateScrollState();
    el.addEventListener('scroll', updateScrollState, { passive: true });
    window.addEventListener('resize', updateScrollState);
    return () => {
      el.removeEventListener('scroll', updateScrollState);
      window.removeEventListener('resize', updateScrollState);
    };
  }, [activeTab, updateScrollState]);

  return (
    <div className="w-full">
      {/* Desktop: tabs centrados con borde inferior. flex-wrap: si el ancho
          útil no alcanza para los 4 tabs (banda tablet con sidebar), envuelven
          a una segunda fila en lugar de clipearse (overflow-hidden conservado
          solo para respetar las esquinas redondeadas del contenedor). */}
      <div
        className="hidden sm:flex flex-wrap border-b border-border bg-card rounded-t-xl overflow-hidden"
        role="tablist"
        aria-label={TABLIST_ARIA_LABEL}
      >
        {TABS.map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onTabChange(tab.id)}
              className={cn(
                "flex-1 flex items-center justify-center gap-2 py-3 px-4 text-xs font-black uppercase tracking-widest transition-colors border-b-2 -mb-px min-h-[44px]",
                isActive
                  ? "border-primary text-primary bg-primary/5"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/30"
              )}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              <span>{tab.label}</span>
              {tab.id === 'annexes' && annexCount > 0 && (
                <span className={cn(
                  "ml-1 px-1.5 py-0.5 rounded text-xs font-mono",
                  isActive ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"
                )}>
                  {annexCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Mobile: scroll horizontal con tabs más compactos. El sticky se aplica
          al contenedor externo para que los indicadores lo acompañen. */}
      <div className="sticky top-0 z-10 sm:hidden">
        <div
          ref={railRef}
          className="flex overflow-x-auto border-b border-border bg-card"
          role="tablist"
          aria-label={TABLIST_ARIA_LABEL}
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {TABS.map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onTabChange(tab.id)}
                className={cn(
                  "flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-black uppercase tracking-widest transition-colors border-b-2 whitespace-nowrap min-h-[44px]",
                  isActive
                    ? "border-primary text-primary bg-primary/5"
                    : "border-transparent text-muted-foreground"
                )}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
                <span>{tab.label}</span>
                {tab.id === 'annexes' && annexCount > 0 && (
                  <span className={cn(
                    "ml-1 px-1.5 py-0.5 rounded text-xs font-mono",
                    isActive ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"
                  )}>
                    {annexCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Indicadores de desplazamiento: solo con overflow real en cada
            dirección. pointer-events-none (no interceptan toques) y
            aria-hidden (decorativos; la lista es accesible por teclado). */}
        {canScrollLeft && (
          <div
            aria-hidden="true"
            data-testid="tabs-scroll-left"
            className="pointer-events-none absolute inset-y-0 left-0 z-20 flex w-7 items-center justify-start bg-gradient-to-r from-card via-card/80 to-transparent pl-0.5"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full border border-border bg-card shadow-sm">
              <ChevronLeft className="h-3.5 w-3.5 text-muted-foreground" />
            </span>
          </div>
        )}
        {canScrollRight && (
          <div
            aria-hidden="true"
            data-testid="tabs-scroll-right"
            className="pointer-events-none absolute inset-y-0 right-0 z-20 flex w-7 items-center justify-end bg-gradient-to-l from-card via-card/80 to-transparent pr-0.5"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full border border-border bg-card shadow-sm">
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export default CostSheetMainTabs;
