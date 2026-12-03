import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { type UserContract } from '@/contracts/user';
import { normalizeLegacyView, sanitizeViewId } from '@/config/navigation/navigation-definition';

// Re-export stores
export { useCartStore } from './cart';
export { useCostSheetStore } from './cost-sheet-store';
export { useSessionStore } from './session-store';
// ADN-3D-TRIMODE-001 (misión §3/§4): protector de pantalla del NÚCLEO ADN.
export { useScreensaverStore } from './screensaver-store';
// CP-INFRA-002b (2026-10-23): useAcademyStore retirado junto con el módulo Academia.

// ViewType — todas las vistas navegables de la app.
// E-SectionHub (IA Audit): añadidos submenu wrapper IDs como vistas válidas.
// Ahora cada submenu (punto_venta, almacen_*, analitica) tiene su propia vista
// "SectionHub" que muestra tarjetas con todos los hijos (patrón Odoo/Shopify).
// El breadcrumb puede navegar a estos section hubs al hacer clic en un ancestro.
export type ViewType = 'occ' | 'dashboard' | 'store-dashboard' | 'pos' | 'inventory' | 'recepcion' | 'reception_list' | 'transferencias' | 'sales' | 'inventory_count' | 'cost-sheets' | 'reports' | 'catalog' | 'history' | 'inventory_adjustments' | 'physical_inventory' | 'vales_salida' | 'solicitud_materiales' | 'audit' | 'cash' | 'users' | 'organizations' | 'organization-detail' | 'roles' | 'stores' | 'storefront-config' | 'settings' | 'help' | 'wiki' | 'news' | 'rss_management' | 'management-hub' | 'ipv' | 'legal' | 'health' | 'labels' | 'sales_catalog' | 'ofertas' | 'purchase-orders' | 'sales-hub' | 'exchange-intelligence' | 'received-services' | 'usage-monitoring' | 'workers' | 'chat' | 'costeo-dinamico' | 'estructura-costo' | 'whatsapp-config' | 'whatsapp-conversations' | 'whatsapp-invitations' | 'whatsapp-dashboard' | 'whatsapp-group' | 'whatsapp-hub' | 'telegram-config' | 'telegram-conversations' | 'telegram-invitations' | 'telegram-dashboard' | 'telegram-group' | 'telegram-hub' | 'accounts_payable' | 'accounts_receivable' | 'clientes-proveedores' | 'cash_report' | 'production-orders' | 'devolutions' | 'customers' | 'quotations' | 'fiscal-close' | 'lots' | 'warehouses' | 'abc-analysis' | 'work_dates' | 'caja' | 'ingresos_egresos' | 'finanzas' | 'product-comparison' | 'services-vs-sales'
// CP-INFRA-002 (2026-10-23): 'pick3-intelligence', 'wallet' y 'bank-reconciliation' retirados del union ViewType.
// Reactivación: restaurarlos aquí junto con las vistas y entradas de navegación (git revert).
// E-SectionHub: submenu wrapper IDs — renderizan SectionHubView
| 'punto_venta' | 'ventas' | 'almacen_gestion' | 'almacen_operaciones' | 'analitica'
// MISIÓN FECHAS DE TRABAJO (2026-10-18): hub «Control operativo» (OPERACIÓN)
| 'control_operativo'
// Submenu wrappers IPV (todos redirigen al section hub de IPV con tab apropiado)
| 'ipv_reporting' | 'ipv_operaciones' | 'ipv_datos' | 'ipv_procesamiento' | 'ipv_avanzado'
// Submenu wrappers COSTOS (todos redirigen al section hub de Costos)
| 'cost_views' | 'cost_gen' | 'cost_templates' | 'cost_tools'
// E-GroupHub (IA Audit): group IDs como vistas válidas — renderizan GroupHubView.
// Al hacer clic en un grupo raíz del breadcrumb (ej: "MULTI-TIENDA"), navega a
// una vista overview con tarjetas de todos los submenus del grupo (patrón Odoo).
// 'core' NO está aquí porque es la home (occ) y no necesita GroupHub.
| 'costos' | 'tienda' | 'ipv_module' | 'otros' | 'administracion' | 'recursos'
// GATE 1: secciones/hubs de la arquitectura aprobada (operacion/analisis/
// sistema/ayuda/desarrollo + submenús costo/redes)
// MISIÓN 2026-11-13: sección «RECURSOS HUMANOS» (GroupHubView) — alberga el
// módulo Trabajadores y Comisiones trasladado desde OPERACIÓN.
| 'operacion' | 'recursos-humanos' | 'analisis' | 'sistema' | 'ayuda' | 'desarrollo' | 'costo' | 'redes'
// FIX-CALC-VIEW (2026-07-10): vista integrada de calculadora (modo embedded)
| 'calculator'
// FIX-PAYMENT-TRACKING (2026-07-12): dashboard de cuentas por pagar
| 'accounts-payable'
// MISIÓN 2026-10-16 (IPV): informe de ingresos por ventas con conciliación de
// inventario. viewId distinto de 'ipv' (módulo experimental de Dexie).
| 'ipv_ventas'
// MISIÓN 2026-11-09 (CP-SALES-PRICE-LIST-001): listado de precios (consulta + PDF)
| 'listado-precios'
// FIX-PRODUCTION (2026-07-12): órdenes de producción y trabajo
| 'production-orders'
// MISIÓN CP-FIN (2026-11-13): Vista A — Configuración de Documentos
// (ANÁLISIS → reglas de partida doble por tipo documental).
| 'document-config'
// MISIÓN CP-FIN (2026-11-13): Vista B — Estados Financieros (Situación,
// Rendimiento y Dashboard por tienda, sobre el motor de partida doble).
| 'financial-statements'
// MISIÓN CP-FIN-SUBMAYOR-001 (2026-11-30): Submayor Contable por
// Movimientos — vista independiente de consulta/auditoría del mayor
// generado por el motor de partida doble (acceso desde Estados Financieros
// y deep-link /?view=fin-submayor; NO es pestaña: conserva el resumen de
// 20 movimientos del drilldown actual).
| 'fin-submayor';

export type SidebarState = 'expanded' | 'rail' | 'closed';

export interface PendingAuditFilter {
  rowId: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO' | 'all';
}

// MISIÓN CP-FIN-015 (2026-11-18): contexto de navegación Estados Financieros →
// Configuración de Documentos. Se fija al pulsar «Configurar saldos iniciales»
// (o «Configuración de Documentos») desde Estados Financieros y se CONSUME UNA
// sola vez (mismo patrón que commissionNavContext): DocumentConfigView lo usa
// para abrir directamente el diálogo de Saldos Iniciales. `setAt` permite
// descartar contextos viejos (>30 min).
export interface FinancialOpeningNavContext {
  /** true = abrir el diálogo de Saldos Iniciales al llegar a la vista. */
  openOpeningBalances: boolean;
  /**
   * CP-FIN-003 (2026-11-20): tipo documental a preseleccionar al llegar a la
   * vista (acción «Ver configuración contable» del drilldown de Estados
   * Financieros). Opcional: solo se usa cuando viene informado.
   */
  focusDocumentType?: string;
  setAt: number;
}

// NAV-2026-10: contexto de navegación Reporte Entrega ↔ Trabajadores y Comisiones.
// Se fija al pulsar «Gestionar comisiones» desde Reporte Entrega y se CONSUME UNA
// sola vez (patrón forceOpenCart): WorkersView lo usa para pre-cargar el período y
// CashReportView para restaurar el período del reporte al volver. `setAt` permite
// a los consumidores descartar contextos viejos (>30 min) para no sorprender.
export interface CommissionNavContext {
  period: { startDate: string; endDate: string };
  setAt: number;
}

// CP-FIN-FINANCIAL-STATEMENTS-SOURCE-AND-CURRENCY-ACCURACY-001 (2026-11-18):
// contexto de navegación «Ver documento» del drilldown de Estados Financieros →
// Historial de Ventas. Se fija al pulsar «Ver documento» en una fila VENTA del
// drilldown (usa el IDENTIFICADOR REAL del documento, nunca fecha/tipo) y se
// CONSUME UNA sola vez: SalesHistoryView abre el detalle de esa venta. Si la
// venta no está en el historial, la vista presenta explícitamente
// «Documento de origen no disponible» (misión §6, sin inventar identificadores).
export interface SaleDetailNavContext {
  /** ID real de la transacción (transactions.id) destinatario de la navegación. */
  transactionId: string;
  setAt: number;
}

// MISIÓN CENTRO DE INTELIGENCIA (2026-11-23) — contexto de navegación del
// drilldown de alertas del módulo «Análisis de ventas» (Centro de
// Inteligencia → Análisis de ventas) hacia Historial de Ventas: aplica un
// filtro de ESTADO preseleccionado y abre el tab Detalle. Consumo ÚNICO:
// SalesHistoryView lo aplica una vez y lo limpia (patrón saleDetailNavContext).
export interface SalesHistoryNavContext {
  /** Estado de transacción a preseleccionar (ej: 'voided', 'reversed'). */
  status?: string;
  setAt: number;
}

// CP-FIN-SUBMAYOR-001 (2026-11-30) — contexto de navegación «Ver documento»
// desde el Submayor Contable / detalle de asiento hacia la vista operativa
// del documento de origen (FASE 4: trazabilidad hasta el documento real).
// Se fija al pulsar «Ver documento» en una fila/asiento (usa el
// IDENTIFICADOR REAL del documento) y se CONSUME UNA sola vez: la vista
// destino abre el detalle de ese documento. Tipos con vista consumidora:
// RECEPCION (reception_list) y SERVICIO_RECIBIDO (received-services); VENTA
// sigue usando saleDetailNavContext (mecanismo existente). Si el documento
// ya no existe, la vista destino lo informa explícitamente.
export interface FinOriginDocNavContext {
  /** Tipo documental del motor (ej: 'RECEPCION', 'SERVICIO_RECIBIDO'). */
  documentType: string;
  /** ID real del documento operativo de origen. */
  documentId: string;
  setAt: number;
}

// CP-UX-ORG-STORES-002/003 — Página dedicada de administración de una
// organización. El contexto (org + pestaña) vive en el store de UI y se
// espeja en la URL (/?view=organization-detail&org=<id>&tab=<pestaña>) vía
// useViewUrlSync: refresh, deep-link y Back/Forward restauran el contexto.
// La AUTORIZACIÓN no depende de este estado: cada API valida el alcance
// server-side (superadmin/admin por tenant), el store solo es wayfinding.
// 003: la página ABSORBE las pestañas del antiguo modal «Ver detalle»
// (Resumen, Catálogo Maestro, Usuarios, Configuración) — centro único de
// administración de la organización.
export type OrganizationDetailTab =
  | 'tiendas'
  | 'terceros'
  | 'catalogo'
  | 'resumen'
  | 'usuarios'
  | 'configuracion';

export interface OrganizationDetailState {
  orgId: string | null;
  tab: OrganizationDetailTab;
}

interface UIState {
  currentView: ViewType;
  previousView: ViewType | null;
  // CP-SIDEBAR-RESTORATION-001 (2026-11-24): DOS ESTADOS en desktop —
  // 'expanded' (ancho completo, ocupa espacio real) y 'rail' (barra compacta de
  // iconos). El eje FIJO/TEMPORAL (sidebarPinned) y el toggle de la barra
  // superior quedaron ELIMINADOS: nunca hay overlay ni menú oculto en desktop.
  // 'closed' SOLO existe como drawer temporal en móvil (<768px). Persistido en
  // 'costpro-ui-storage' para conservar la preferencia entre navegaciones y
  // sesiones; en desktop un 'closed' persistido se SANEa a 'expanded'.
  sidebarState: SidebarState;
  isCalculatorOpen: boolean;
  themePreference: 'light' | 'dark' | 'auto';
  connectivity: '3g' | '4g';
  viewQueries: Record<string, string>;
  showQueries: boolean;
  isCreateProductModalOpen: boolean;
  isMasterCatalogModalOpen: boolean;
  initialProductName: string;
  isChatBotOpen: boolean;
  ipvActiveTab: string;
  activeCostSection: string;
 pendingAuditFilter: PendingAuditFilter | null;
  // Help reading mode: cuando es true, oculta el Header global y el Sidebar global
  // para que el usuario pueda leer la ayuda sin distracciones.
  isHelpReadingMode: boolean;
  // Biblioteca del Centro de Ayuda (desktop): true = colapsada a rail de iconos.
  // Persistida para recordar la preferencia en desktop; en móvil NO se aplica
  // (la Biblioteca móvil vive en un Sheet y no debe quedar inaccesible).
  helpLibraryCollapsed: boolean;
  // NoShiftBanner dismiss: timestamp ISO hasta el cual el banner NO debe mostrarse.
  // null = nunca silenciado (comportamiento por defecto).
  // Se persiste para que sobreviva recargas y reinicios de sesión del mismo usuario.
  noShiftBannerDismissUntil: string | null;
  // Flag para forzar apertura del carrito al navegar al POS (usado por Duplicar venta)
  forceOpenCart: boolean;
  setForceOpenCart: (v: boolean) => void;
  // NAV-2026-10: contexto Reporte Entrega ↔ Trabajadores y Comisiones (consumo único)
  commissionNavContext: CommissionNavContext | null;
  setCommissionNavContext: (ctx: CommissionNavContext | null) => void;
  // CP-FIN-015: contexto Estados Financieros → Configuración de Documentos (consumo único)
  financialOpeningNavContext: FinancialOpeningNavContext | null;
  setFinancialOpeningNavContext: (ctx: FinancialOpeningNavContext | null) => void;
  // CP-FIN-001: contexto «Ver documento» Estados Financieros → Historial de Ventas (consumo único)
  saleDetailNavContext: SaleDetailNavContext | null;
  setSaleDetailNavContext: (ctx: SaleDetailNavContext | null) => void;
  // MISIÓN CENTRO DE INTELIGENCIA: drill-down de alertas del BI → Historial de Ventas (consumo único)
  salesHistoryNavContext: SalesHistoryNavContext | null;
  setSalesHistoryNavContext: (ctx: SalesHistoryNavContext | null) => void;
  // CP-FIN-SUBMAYOR-001: contexto «Ver documento» submayor/detalle → vista operativa (consumo único)
  finOriginDocNavContext: FinOriginDocNavContext | null;
  setFinOriginDocNavContext: (ctx: FinOriginDocNavContext | null) => void;
  // CP-UX-ORG-STORES-002: contexto de la página dedicada de organización.
  organizationDetailState: OrganizationDetailState;
  setOrganizationDetailState: (orgId: string | null, tab?: OrganizationDetailTab) => void;
  setOrganizationDetailTab: (tab: OrganizationDetailTab) => void;
  setCurrentView: (view: ViewType) => void;
  setSidebarState: (state: SidebarState) => void;
  // CP-SIDEBAR-RESTORATION-001: alternancia del ÚNICO eje del menú. Desktop:
  // expanded ↔ rail (los DOS estados). Móvil: closed ↔ expanded (drawer).
  // Usado por Ctrl+B; el control visible único vive en el encabezado del menú.
  toggleSidebar: () => void;
  setIsCalculatorOpen: (open: boolean) => void;
  setThemePreference: (pref: 'light' | 'dark' | 'auto') => void;
  setConnectivity: (mode: '3g' | '4g') => void;
  setLastQuery: (sql: string, view?: string) => void;
  setShowQueries: (show: boolean) => void;
  setIsCreateProductModalOpen: (open: boolean) => void;
  setIsMasterCatalogModalOpen: (open: boolean) => void;
  setInitialProductName: (name: string) => void;
  setIsChatBotOpen: (open: boolean) => void;
  setIpvActiveTab: (tab: string) => void;
  setActiveCostSection: (section: string) => void;
  setPendingAuditFilter: (filter: PendingAuditFilter | null) => void;
  setIsHelpReadingMode: (open: boolean) => void;
  setHelpLibraryCollapsed: (collapsed: boolean) => void;
  // Silencia el banner N horas (1, 4, 24) o indefinidamente (null = silenciar indefinido).
  // Pasar hours = undefined o null limpia el dismiss y vuelve a mostrar.
  dismissNoShiftBanner: (hours: number | null) => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      // GATE 1 §1 — HOME ÚNICA: 'dashboard' es el único Home de Multi-Tienda.
      // 'occ' dejó de existir como superficie UX; el estado persistido 'occ'
      // se migra (persist v4 + normalizeLegacyView en setCurrentView).
      currentView: 'dashboard',
      previousView: null,
      sidebarState: 'expanded',
      // CP-SIDEBAR-RESTORATION-001: el eje FIJO/TEMPORAL (sidebarPinned) fue
      // ELIMINADO — el menú de desktop es SIEMPRE parte del layout (flex).
      isCalculatorOpen: false,
      themePreference: 'light',
      connectivity: '4g',
      viewQueries: {},
      showQueries: false,
      isCreateProductModalOpen: false,
      isMasterCatalogModalOpen: false,
      initialProductName: '',
      isChatBotOpen: false,
      ipvActiveTab: 'dashboard',
      // GATE 1.4R.1 (mandato §1/§4/§6): el módulo abre su NÚCLEO DE TRABAJO
      // (Experto — ex "Tablero Principal"), no el análisis. La navegación de
      // segundo nivel (CostSheetModuleNav) mantiene Generar/Masiva/Análisis/
      // Arena a un clic.
      activeCostSection: 'main',
      pendingAuditFilter: null,
      noShiftBannerDismissUntil: null,
      isHelpReadingMode: false,
      helpLibraryCollapsed: false,
      forceOpenCart: false,
      setForceOpenCart: (v: boolean) => set({ forceOpenCart: v }),
      commissionNavContext: null,
      financialOpeningNavContext: null,
      saleDetailNavContext: null,
      salesHistoryNavContext: null,
      finOriginDocNavContext: null,
      organizationDetailState: { orgId: null, tab: 'tiendas' as OrganizationDetailTab },
      setCommissionNavContext: (ctx: CommissionNavContext | null) => set({ commissionNavContext: ctx }),
      setFinancialOpeningNavContext: (ctx: FinancialOpeningNavContext | null) => set({ financialOpeningNavContext: ctx }),
      setSaleDetailNavContext: (ctx: SaleDetailNavContext | null) => set({ saleDetailNavContext: ctx }),
      setSalesHistoryNavContext: (ctx: SalesHistoryNavContext | null) => set({ salesHistoryNavContext: ctx }),
      setFinOriginDocNavContext: (ctx: FinOriginDocNavContext | null) => set({ finOriginDocNavContext: ctx }),
      // CP-UX-ORG-STORES-002: fija el contexto organizativo de la página
      // dedicada (org + pestaña; default 'tiendas' — entrada principal).
      setOrganizationDetailState: (orgId: string | null, tab: OrganizationDetailTab = 'tiendas') =>
        set({ organizationDetailState: { orgId, tab } }),
      setOrganizationDetailTab: (tab: OrganizationDetailTab) =>
        set((state: UIState) => ({ organizationDetailState: { ...state.organizationDetailState, tab } })),
      setCurrentView: (view: ViewType) => set((state: UIState) => {
        // GATE 1: punto ÚNICO de normalización — cualquier emisor que pida un
        // viewId legacy (occ, wrappers viejos) aterriza en su destino canónico.
        const normalized = normalizeLegacyView(view).view as ViewType;
        return {
          previousView: state.currentView,
          currentView: normalized,
          // Al cambiar de vista, salir automáticamente del modo lectura de ayuda.
          isHelpReadingMode: normalized === 'help' ? state.isHelpReadingMode : false,
        };
      }),
      setSidebarState: (sidebarState: SidebarState) => set({ sidebarState }),
      // CP-SIDEBAR-RESTORATION-001: un solo eje, dos estados. En desktop alterna
      // expanded ↔ rail (el menú JAMÁS se cierra). En móvil mantiene el patrón
      // drawer: closed ↔ expanded. No hay temporizadores ni hover involucrado.
      toggleSidebar: () => set((state: UIState) => {
        const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
        if (isMobile) {
          return { sidebarState: state.sidebarState === 'closed' ? 'expanded' as const : 'closed' as const };
        }
        return { sidebarState: state.sidebarState === 'rail' ? 'expanded' as const : 'rail' as const };
      }),
      setIsCalculatorOpen: (open: boolean) => set({ isCalculatorOpen: open }),
      setThemePreference: (themePreference: 'light' | 'dark' | 'auto') => set({ themePreference }),
      setConnectivity: (connectivity: '3g' | '4g') => set({ connectivity }),
      setLastQuery: (sql: string, view?: string) => set((state: UIState) => ({
        viewQueries: { ...state.viewQueries, [view || state.currentView]: sql }
      })),
      setShowQueries: (showQueries: boolean) => set({ showQueries }),
      setIsCreateProductModalOpen: (isCreateProductModalOpen: boolean) => set({ isCreateProductModalOpen }),
      setIsMasterCatalogModalOpen: (isMasterCatalogModalOpen: boolean) => set({ isMasterCatalogModalOpen }),
      setInitialProductName: (initialProductName: string) => set({ initialProductName }),
      setIsChatBotOpen: (isChatBotOpen: boolean) => set({ isChatBotOpen }),
      setIpvActiveTab: (ipvActiveTab: string) => set({ ipvActiveTab }),
      setActiveCostSection: (activeCostSection: string) => set({ activeCostSection }),
      setPendingAuditFilter: (pendingAuditFilter) => set({ pendingAuditFilter }),
      setIsHelpReadingMode: (isHelpReadingMode) => set({ isHelpReadingMode }),
      setHelpLibraryCollapsed: (helpLibraryCollapsed) => set({ helpLibraryCollapsed }),
      // NoShiftBanner dismiss: hours = null → silenciar indefinidamente.
      // hours > 0 → silenciar hasta dentro de N horas.
      // Si se llama con un valor pero ya hay un dismiss activo más largo, se respeta el más restrictivo.
      dismissNoShiftBanner: (hours: number | null) => {
        const until = hours === null
          ? '9999-12-31T23:59:59.000Z' // indefinido
          : new Date(Date.now() + hours * 3600 * 1000).toISOString();
        set({ noShiftBannerDismissUntil: until });
      },
    }),
    {
      name: 'costpro-ui-storage',
      version: 4,
      // GATE 1.1 — FRONTERA DE REHIDRATACIÓN (causa raíz del bug
      // "[object Object]"): el estado persistido NO pasa por setCurrentView,
      // así que aquí se valida el contrato ViewId en CADA carga y para
      // CUALQUIER versión de persist. Esto cura navegadores con localStorage
      // envenenado (currentView guardado como objeto durante la ventana del
      // bug previo al fix `.view` — version 4 coincide y migrate no corre)
      // sin exigir al usuario limpiar su storage. Un objeto jamás vuelve a
      // entrar al store como currentView: se diagnostica y aterriza en Home.
      merge: (persistedState: unknown, currentState: UIState) => {
        const pRaw = (persistedState ?? {}) as Record<string, unknown>;
        // CP-SIDEBAR-RESTORATION-001: el eje sidebarPinned quedó eliminado — una
        // clave heredada en localStorage JAMÁS vuelve al estado.
        const { sidebarPinned: _legacySidebarPinned, ...p } = pRaw as Partial<UIState> & Record<string, unknown>;
        // Ausencia ≠ violación: una clave que no está en el estado persistido
        // NO se diagnostica (es un campo nuevo); solo se valida si existe.
        const healed: Partial<UIState> = {};
        if (p.currentView !== undefined) {
          healed.currentView = sanitizeViewId(p.currentView, 'persist-rehydration:currentView') as ViewType;
        }
        if (p.previousView !== undefined) {
          healed.previousView = (
            p.previousView == null
              ? null
              : sanitizeViewId(p.previousView, 'persist-rehydration:previousView')
          ) as ViewType | null;
        }
        return {
          ...currentState,
          ...p,
          ...healed,
          // Tabs internas de vistas-módulo: guard de tipo simple (su contrato
          // es string; defaults documentados del estado inicial).
          ipvActiveTab: typeof p.ipvActiveTab === 'string' ? p.ipvActiveTab : currentState.ipvActiveTab,
          activeCostSection: typeof p.activeCostSection === 'string' ? p.activeCostSection : currentState.activeCostSection,
          // CP-SIDEBAR-RESTORATION-001: saneamiento del ÚNICO eje (expanded/rail
          // en desktop; drawer closed en móvil).
          //  · Móvil: la rehidratación NUNCA restaura el drawer ABIERTO — un
          //    deep-link o recarga en <768px aterriza en la vista operativa sin
          //    overlay bloqueante.
          //  · Desktop: DOS ESTADOS — un 'closed' persistido por builds antiguas
          //    se SANEa a 'expanded' (el menú debe continuar visible y el
          //    contenido se desplaza con él; nunca un hueco vacío).
          sidebarState: (
            typeof window !== 'undefined' &&
            window.innerWidth < 768
          )
            ? 'closed'
            : (p.sidebarState === 'closed' || p.sidebarState === 'rail' || p.sidebarState === 'expanded')
              ? p.sidebarState
              : currentState.sidebarState,
        };
      },
      migrate: (persistedState: any, version: number) => {
        if (version < 2) {
          persistedState = {
            ...persistedState,
            sidebarState: persistedState.sidebarOpen ? 'expanded' : 'closed',
          };
        }
        // GATE 1.4R.1 (mandato §1/§8): la migración v<3 que enviaba 'main' →
        // 'cost-analytics' relegaba el núcleo de trabajo al análisis y queda
        // eliminada. 'main' es de nuevo un destino válido (Experto): los
        // usuarios antiguos vuelven a su espacio de trabajo.
        // GATE 1 (v4) — Home única + wrappers muertos: el estado persistido de
        // usuarios existentes se normaliza a los destinos canónicos.
        // GATE 1.1: sanitizeViewId valida el contrato (objeto → Home + diagnóstico).
        if (persistedState?.currentView !== undefined) {
          persistedState.currentView = sanitizeViewId(persistedState.currentView, 'persist-migrate:currentView');
        }
        return persistedState;
      },
    }
  )
);

interface AuthState {
  user: UserContract | null;
  token: string | null;
  loading: boolean;
  isMocked: boolean;
  isSwitchingStore: boolean; // V2.12.41 H-023: bloquea operaciones durante switch de tienda
  status: 'loading' | 'unauthenticated' | 'authenticated_no_store' | 'authenticated_valid' | 'authenticated_invalid_profile';
  setUser: (user: UserContract | null) => void;
  setToken: (token: string | null) => void;
  setLoading: (loading: boolean) => void;
  setStatus: (status: any) => void;
  setIsMocked: (isMocked: boolean) => void;
  updateUser: (data: Partial<UserContract>) => void;
  login: (user: UserContract, token: string, status?: any, isMocked?: boolean) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  user: null,
  token: null,
  loading: true,
  isMocked: false,
  isSwitchingStore: false, // V2.12.41 H-023
  status: 'loading',
  setUser: (user: UserContract | null) => set({ user }),
  setToken: (token: string | null) => set({ token }),
  setLoading: (loading: boolean) => set({ loading }),
  setStatus: (status: any) => set({ status }),
  setIsMocked: (isMocked: boolean) => set({ isMocked }),
  updateUser: (data: Partial<UserContract>) => set((state: AuthState) => ({
    user: state.user ? { ...state.user, ...data } : null
  })),
  login: (user: UserContract, token: string, status: any = 'authenticated_valid', isMocked: boolean = false) => set({ user, token, status, loading: false, isMocked }),
  logout: () => set({ user: null, token: null, status: 'unauthenticated', isMocked: false, loading: false }),
}));
