'use client';

/**
 * AICommandCenterView — la "Inicio" de CostPro.
 *
 * HOME/SALES/PERFORMANCE DEFAULTS — CAMBIO 1 (composición de Inicio):
 *
 *   INICIO
 *   ├── Dashboard de la tienda activa   ← DashboardView (reutilizada, no
 *   │                                      se crea un dashboard nuevo)
 *   │     ├── Resumen de Indicadores (gráfico circular)
 *   │     └── Acciones recientes (al lado del gráfico — DASHBOARD V3)
 *   └── Darian
 *       ¿En qué puedo ayudarte? + sugerencias
 *
 *   └── Alertas Críticas (stock bajo) — ÚLTIMA sección del Panel de Control
 *       (DASHBOARD V3 — feat/dashboard-v3-audit-ux FASE 6)
 *
 *   - El Dashboard KPI es la MISMA vista 'store-dashboard' certificada:
 *     tras la REMEDIACIÓN (fix/dashboard-active-store) responde a la tienda
 *     activa para TODOS los roles (user.activeStoreId real). Prop `embedded`:
 *     PageHeader en h2 (GATE 16: una sola h1 por página — el Header del shell
 *     pinta "Inicio").
 *   - DASHBOARD V3 (FASE 4/5): "Acciones recientes" (RecentActivityPanel) se
 *     pasa como `aside` del dashboard para que quede AL LADO del gráfico
 *     circular en desktop (apilado en mobile) — única representación
 *     canónica; la instancia duplicada al final del Inicio se retiró.
 *   - ADN-3D-TRIMODE-001 (misión §1): el NÚCLEO ADN · IDENTIDAD se integra
 *     en el grid de IndicatorsSummary vía slot `media` (filas compartidas con
 *     los indicadores y la tarjeta cambiaria — altura estricta); el aside
 *     queda solo con Acciones recientes.
 *   - DASHBOARD V3 (FASE 6): "Alertas Críticas" sale del widget del dashboard
 *     y pasa al final del Inicio, después de Darian (DashboardAlertsSection,
 *     autocontenida). Sin duplicar: una sola instancia.
 *   - Hero conversacional: motor ChatBot existente en modo `embedded`
 *     (GATE 18: reutilizar, no reconstruir).
 *   - GATE 9: en conversación activa el contenido conversacional toma
 *     prioridad — el dashboard, las acciones recientes y las alertas se
 *     desmontan (mismo comportamiento certificado del panel de recents).
 *   - Desktop: columna central max-w-4xl para el chat — espaciosa, sobria,
 *     empresarial (GATE 13); el dashboard usa el ancho del shell.
 *
 * Accesibilidad (GATE 16): SIN h1 propio — el Header del shell ya pinta el
 * h1 de la vista ("Inicio"); dashboard embebido y hero del chat son h2.
 *
 * Navegación (GATE 11): esta vista ES el ViewType 'dashboard' (HOME_VIEW,
 * contrato GATE 1 §1). La entrada de menú "Dashboard" (OPERACIÓN) apunta a
 * 'store-dashboard' — la misma vista a pantalla completa.
 */

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { cn } from '@/lib/utils';
// PERF-ADN-MOBILE-001: esqueleto con la composición real — el placeholder
// anterior (h-40 = 160px) era reemplazado por ~1500-1900px de contenido en
// cuanto cargaba el chunk del dashboard: el mayor desplazamiento CLS medido
// del Inicio (todo lo inferior, chat incluido, se movía >1300px).
import { DashboardHeaderSkeleton, DashboardLoadingSkeleton } from './DashboardLoadingSkeleton';
// ADNEGOCIO-DATA-PERF-002 (O7): loaders compartidos — el warm-up de
// HomePageClient usa LAS MISMAS expresiones de import que los dynamic() de
// abajo, de modo que el chunk precalentado sea EXACTAMENTE el que consume el
// runtime (Turbopack chunking por contexto de importador).
import { loadChatBot, loadDashboardView, loadRecentActivityPanel } from './lazy';

const ChatBot = dynamic(() => loadChatBot().then(m => m.ChatBot), {
  ssr: false,
  loading: () => (
    <div className="h-full flex items-center justify-center" aria-hidden="true">
      <div className="animate-pulse text-xs text-muted-foreground/40 uppercase tracking-widest font-bold">
        Cargando Darian…
      </div>
    </div>
  ),
});

const DashboardView = dynamic(
  () => loadDashboardView().then(m => m.default),
  {
    ssr: false,
    loading: () => (
      // PERF-ADN-MOBILE-001: misma composición que el gate de datos del
      // dashboard (encabezado + secciones) → la transición placeholder→chunk
      // no cambia la altura del bloque ni desplaza el contenido inferior.
      <div className="space-y-6 w-full">
        <DashboardHeaderSkeleton />
        <DashboardLoadingSkeleton />
      </div>
    ),
  }
);

const RecentActivityPanel = dynamic(
  () => loadRecentActivityPanel().then(m => m.default),
  {
    ssr: false,
    // PERF-ADN-MOBILE-001: el panel renderizaba null mientras cargaba su
    // chunk (+226px tardíos medidos al aparecer el contenido). Reserva la
    // huella del panel (encabezado + 3 tarjetas de acción) durante la carga.
    loading: () => (
      <div aria-hidden="true">
        <div className="flex items-center gap-2 mb-3">
          <div className="h-3.5 w-3.5 rounded bg-muted/20 animate-pulse" />
          <div className="h-4 w-32 rounded bg-muted/20 animate-pulse" />
        </div>
        <div className="space-y-2">
          <div className="h-[54px] rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-[54px] rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-[54px] rounded-xl bg-muted/20 animate-pulse" />
        </div>
      </div>
    ),
  }
);

// ADN-DASHBOARD-INTEGRATION-001 + ADN-3D-TRIMODE-001 (misión §1/§5): el
// «NÚCLEO ADN · IDENTIDAD» viaja ahora como slot `media` del DashboardView —
// se integra en el MISMO grid de IndicatorsSummary (áreas compartidas), de
// modo que su borde superior ES la línea de inicio de la fila de indicadores
// (Transacciones · Ticket promedio · Unidades vendidas) y su borde inferior
// ES el límite inferior de la tarjeta «Dólar informal · USD», a cualquier
// resolución y sin alturas arbitrarias. Chunk lazy con ssr:false: three.js
// queda fuera del first-load JS. El skeleton llena la celda del grid (sin
// CLS). GATE 9 intacto: con conversación activa toda la sección (indicadores
// + núcleo ADN) se desmonta y el effect del componente libera WebGL/GPU.
const AdnCoreIdentity = dynamic(
  () => import('./AdnCoreIdentity').then(m => m.default),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden="true"
        data-testid="adn-core-loading"
        className="h-full min-h-[240px] w-full rounded-2xl border border-border/40 bg-muted/10 animate-pulse"
      />
    ),
  }
);

export default function AICommandCenterView() {
  // GATE 9: estado inicial (dashboard + bienvenida + recents) vs conversación
  // activa (prioridad conversacional). El ChatBot notifica vía callback — sin
  // estado global nuevo, sin duplicar persistencia (GATE 18).
  const [hasActiveConversation, setHasActiveConversation] = useState(false);

  const handleConversationChange = (hasMessages: boolean) => {
    setHasActiveConversation(hasMessages);
  };

  return (
    <div
      className="h-full w-full overflow-y-auto overflow-x-hidden"
      data-testid="ai-command-center"
    >
      {/* CAMBIO 1 — Dashboard de la tienda activa (solo estado inicial; la
          conversación activa lo desmonta — GATE 9).
          DASHBOARD V3 — FASE 4/5: RecentActivityPanel viaja como `aside`
          (al lado del gráfico circular en desktop; única instancia).
          ADN-DASHBOARD-INTEGRATION-001: el NÚCLEO ADN · IDENTIDAD completa
          la columna derecha, DEBAJO de Acciones recientes — sin panel
          adicional: el propio componente es la escena (fondo cinematográfico
          integrado al Dashboard oscuro). */}
      {!hasActiveConversation && (
        <section
          aria-label="Dashboard de la tienda activa"
          data-testid="inicio-store-dashboard"
          className="w-full px-3 sm:px-6 pt-4"
        >
          <DashboardView
            embedded
            media={
              // ADN-3D-TRIMODE-001 modo dashboard: la celda del grid gobierna la
              // altura (filas kpis+dólar) — el componente se adapta con h-full.
              <AdnCoreIdentity mode="dashboard" className="h-full min-h-[240px]" />
            }
            aside={
              <div className="flex flex-col gap-6 min-w-0">
                <RecentActivityPanel />
              </div>
            }
          />
        </section>
      )}

      <div
        className={cn(
          'mx-auto w-full max-w-4xl flex flex-col px-3 sm:px-6',
          hasActiveConversation ? 'h-full min-h-0' : 'min-h-full'
        )}
      >
        {/* Motor conversacional existente — hero + composer + sugerencias */}
        <div
          className={cn(
            'flex flex-col w-full',
            hasActiveConversation
              ? 'flex-1 min-h-0' // conversación activa: toda la altura disponible
              : 'min-h-[540px] shrink-0' // estado inicial: altura estable para hero + recents
          )}
        >
          <ChatBot embedded onConversationChange={handleConversationChange} />
        </div>
      </div>

      {/* ADNEGOCIO-UI (misión §3): el bloque «Alertas Críticas» (stock bajo)
          se RETIRA del Panel de Control — la información original permanece
          intacta en su módulo (Inventario) y el acceso a los productos en
          stock crítico sigue en el propio módulo. No se reintroduce bajo
          otro nombre ni se duplica la información de Conciliación. */}
    </div>
  );
}
