'use client';
import { logger } from '@/lib/logger';

import React, { useState, useEffect, useTransition, Suspense, useRef, useCallback } from 'react';
import { useAuthStore, useUIStore, ViewType } from '@/store';
import { isAdminLevel } from '@/lib/roles';
import { isViewAllowedForRole } from '@/config/navigation/sidebar.structure';
import { Header } from '@/components/views/terminal/Header';
import Sidebar from '@/components/views/terminal/Sidebar';
import { ParticleBackground } from '@/components/ui/ParticleBackground';
import { useTerminalNavigation } from '@/hooks/ui/useTerminalNavigation';
import { useViewUrlSync } from '@/hooks/ui/useViewUrlSync';
import { assertNavigationIntegrity, isViewIdContractViolation } from '@/config/navigation/navigation-definition';
import { useQueryClient } from '@tanstack/react-query';
import { prefetchProducts } from '@/hooks/api/useProducts';
import { prefetchTransactions } from '@/hooks/api/useTransactions';
import { prefetchDashboardData } from '@/hooks/api/useDashboard';
import { prefetchAuditLogs } from '@/hooks/api/useAuditLogs';
import { prefetchReceptions } from '@/hooks/api/useReceptions';
import { useStores } from '@/hooks/api/useStores';
import { useStoreSwitcher } from '@/hooks/ui/useStoreSwitcher';
import { userService } from '@/services/user-service';
// ADNEGOCIO-DATA-PERF-002: señal de arranque + rango del KPI compartido con la vista.
import { useBootIdle, useBootSettled } from '@/lib/boot-ready';
import { getDashboardDateRange } from '@/lib/kpi/dashboard-range';
import { toast } from 'sonner';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { NoStoreGuard } from '@/components/ui/NoStoreGuard';
import { useStoreDeletedMonitor } from '@/hooks/ui/useStoreDeletedMonitor';
import { useStoreInactivityMonitor } from '@/hooks/ui/useStoreInactivityMonitor'; // F3-T06
import { useRecentStores } from '@/hooks/ui/useRecentStores'; // F5-T03
import { useSwipeNavigation } from '@/hooks/ui/useSwipeNavigation'; // F5-T03
import { MobileTabBar } from '@/components/views/terminal/MobileTabBar'; // F5-T02
import ScrollToTop from '@/components/ui/ScrollToTop'; // B4
import { HelpFloatingButton } from '@/components/views/terminal/views/help/HelpFloatingButton';
import { CostProLoader } from '@/components/ui/CostProLoader';
import { ViewLoadingSplash } from '@/components/ui/ViewLoadingSplash';
import { getNavigationRoute } from '@/config/navigation/navigation-map';
import dynamic from 'next/dynamic';
import { useIsMobile } from '@/hooks/ui/useMobile';
import ChunkErrorBoundary from '@/components/ui/ChunkErrorBoundary';
import MobileSafeContainer from '@/components/ui/MobileSafeContainer';
// ADN-ENTRADA-BLOQUEO-001: bloqueo inteligente — inactividad (5 min, conservada)
// + botón manual «Bloquear», MISMA pantalla y MISMO desbloqueo por contraseña.
// El hook de restauración (recarga/multi-pestaña) también vive solo aquí dentro.
import { useIdleScreensaver } from '@/hooks/ui/useIdleScreensaver';
import { useLockSession } from '@/hooks/ui/useLockSession';
import { useScreensaverStore } from '@/store/screensaver-store';
import { ScreensaverOverlay } from '@/components/views/terminal/ScreensaverOverlay';
import { LockPortalHost } from '@/components/views/terminal/LockPortalHost';
import { useKeyboardShortcuts } from '@/hooks/ui/useKeyboardShortcuts';
import { KeyboardShortcutsModal } from '@/components/ui/KeyboardShortcutsModal';
import { NavigationBreadcrumb } from '@/components/ui/NavigationBreadcrumb';
// ADN-ENHANCED-AMBIENT-001 (PARTE 2): sistema GLOBAL de iluminación ambiental
// del modo Enhanced — dos halos estáticos montados UNA vez en la raíz del
// shell (persisten entre vistas; nunca por módulo).
import AdnAmbientLights from '@/components/views/terminal/AdnAmbientLights';
// ADNEGOCIO-DATA-PERF-002 (O7): loaders compartidos del Inicio (misma URL de
// chunk para warm-up y runtime — ver lazy.ts).
import { loadAICommandCenterView, loadDashboardView } from '@/components/views/terminal/views/dashboard/lazy';

// FIX: ViewErrorBoundary defined at MODULE level — prevents unmount/remount
// on every TerminalShell re-render (was defined inside renderView, causing
// React to treat it as a new component type each time, destroying child state).
import { ErrorBoundary } from '@/components/ErrorBoundary';
function ViewErrorBoundary({ children, viewName }: { children: React.ReactNode; viewName: string }) {
  return (
    <ErrorBoundary
      fallback={
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="text-center space-y-3">
            <p className="text-destructive font-medium">Error al cargar {viewName}</p>
            <button onClick={() => window.location.reload()} className="text-sm text-primary hover:underline">
              Reintentar
            </button>
          </div>
        </div>
      }
    >
      {children}
    </ErrorBoundary>
  );
}

// CAMBIO 2026-10 (vista dedicada): el antiguo CashReportWrapper (que montaba
// el overlay CashReportModal con open=true) se sustituye por CashReportView —
// vista de primer nivel con PageHeader, tabs y vista previa. El modal se
// eliminó: esta es la única implementación del reporte (fuente única).
const CashReportView = dynamic(() => import('@/components/views/terminal/views/cash/CashReportView'), { ssr: false });
// MISIÓN 2026-10-16 (IPV): informe de ingresos por ventas con conciliación de
// inventario — vista canónica única bajo OPERACIÓN → Ventas.
const IpvVentasView = dynamic(() => import('@/components/views/terminal/views/ipv_ventas/IpvVentasView'), { ssr: false });
// MISIÓN 2026-11-09 (CP-SALES-PRICE-LIST-001): listado de precios por rango de
// SKU — consulta + PDF doble columna (vista canónica única bajo Ventas).
const PriceListView = dynamic(() => import('@/components/views/terminal/views/price_list/PriceListView'), { ssr: false });

const DashboardView = dynamic(() => loadDashboardView(), { ssr: false });
// AI COMMAND CENTER: la nueva Inicio (hero conversacional de Darian +
// Acciones recientes). El Dashboard KPI anterior vive en 'store-dashboard'.
// ADNEGOCIO-DATA-PERF-002 (O7): loader compartido con el warm-up de
// HomePageClient — misma URL de chunk para warm-up y runtime.
const AICommandCenterView = dynamic(() => loadAICommandCenterView(), { ssr: false });
// GATE 1 §1: OCCView retirada como superficie UX. 'occ' queda como alias
// técnico de migración: el store normaliza a 'dashboard' y el case 'occ'
// renderiza la home única (código de OCCView ya no se carga).
const ChatBotView = dynamic(() => import('@/components/views/terminal/views/chat/ChatBotView'), { ssr: false });
const CosteoDinamicoView = dynamic(() => import('@/components/views/terminal/views/costeo_dinamico/CosteoDinamicoView'), { ssr: false });
const EstructuraCostoView = dynamic(() => import('@/components/views/terminal/views/costeo_dinamico/EstructuraCostoView'), { ssr: false });
const WhatsAppConfigView = dynamic(() => import('@/components/views/terminal/views/whatsapp/WhatsAppConfigView'), { ssr: false });
const WhatsAppConversationsView = dynamic(() => import('@/components/views/terminal/views/whatsapp/WhatsAppConversationsView'), { ssr: false });
const WhatsAppInvitationsView = dynamic(() => import('@/components/views/terminal/views/whatsapp/WhatsAppInvitationsView'), { ssr: false });
const WhatsAppDashboardView = dynamic(() => import('@/components/views/terminal/views/whatsapp/WhatsAppDashboardView'), { ssr: false });
const WhatsAppGroupView = dynamic(() => import('@/components/views/terminal/views/whatsapp/WhatsAppGroupView'), { ssr: false });
// FIX-SOCIAL-HUB (2026-07-04): Hub unificado con tabs internos
const WhatsAppHubView = dynamic(() => import('@/components/views/terminal/views/whatsapp/WhatsAppHubView'), { ssr: false });
const TelegramHubView = dynamic(() => import('@/components/views/terminal/views/whatsapp/TelegramHubView'), { ssr: false });
// Fase T5: Telegram Bot — serverless-native, Vercel-compatible
const TelegramConfigView = dynamic(() => import('@/components/views/terminal/views/telegram/TelegramConfigView'), { ssr: false });
const TelegramConversationsView = dynamic(() => import('@/components/views/terminal/views/telegram/TelegramConversationsView'), { ssr: false });
const TelegramInvitationsView = dynamic(() => import('@/components/views/terminal/views/telegram/TelegramInvitationsView'), { ssr: false });
const TelegramDashboardView = dynamic(() => import('@/components/views/terminal/views/telegram/TelegramDashboardView'), { ssr: false });
const TelegramGroupView = dynamic(() => import('@/components/views/terminal/views/telegram/TelegramGroupView'), { ssr: false });
// CP-INFRA-002: Pick3IntelligenceView y WalletView retirados del producto activo.
// F6e (2026-12-19): Pick3 retirado INTEGRALMENTE del código (decisión del
// propietario — sin reactivación prevista); Wallet conserva su procedimiento
// de reactivación en docs/CP-INFRA-002-REACTIVACION.md.
const POSView = dynamic(() => import('@/components/views/terminal/views/pos/POSView'), { ssr: false });
const SalesHistoryView = dynamic(() => import('@/components/views/terminal/views/sales/SalesHistoryView'), { ssr: false });
const UsersManagementView = dynamic(() => import('@/components/views/terminal/views/users/UsersManagementView'), { ssr: false });
const OrganizationsView = dynamic(() => import('@/components/views/terminal/views/organizations/OrganizationsView'), { ssr: false });
// CP-UX-ORG-STORES-002: página DEDICADA de administración de una organización
// (pestañas Tiendas | Clientes y Proveedores; contexto org+tab en la URL).
const OrganizationAdminPage = dynamic(() => import('@/components/views/terminal/views/organizations/OrganizationAdminPage'), { ssr: false });
const RolesManagementView = dynamic(() => import('@/components/views/terminal/views/users/RolesManagementView'), { ssr: false });
const StoresManagementView = dynamic(() => import('@/components/views/terminal/views/stores/StoresManagementView'), { ssr: false });
const StorefrontConfigView = dynamic(() => import('@/components/views/terminal/views/stores/StorefrontConfigView'), { ssr: false });
const AuditGlobalView = dynamic(() => import('@/components/views/terminal/views/audit/AuditGlobalView'), { ssr: false });
const InventoryView = dynamic(() => import('@/components/views/terminal/views/inventory/InventoryView'), { ssr: false });
const CatalogView = dynamic(() => import('@/components/views/terminal/views/catalog/CatalogView'), { ssr: false });
const CostSheetView = dynamic(() => import('@/components/views/terminal/views/cost_sheet/CostSheetView'), { ssr: false });
const ReportsView = dynamic(() => import('@/components/views/terminal/views/reports/ReportsView'), { ssr: false });
const ExchangeIntelligenceView = dynamic(() => import('@/components/views/terminal/views/exchange_intelligence/ExchangeIntelligenceView'), { ssr: false });
const ReceivedServicesView = dynamic(() => import('@/components/views/terminal/views/received_services/ReceivedServicesView'), { ssr: false });
const ServicesVsSalesView = dynamic(() => import('@/components/views/terminal/views/analysis/ServicesVsSalesView'), { ssr: false });
const IPVView = dynamic(() => import('@/components/views/terminal/views/ipv/IPVView'), { ssr: false });
// CP-INFRA-002b (2026-10-23): AcademyView retirado junto con el módulo Academia.
const InventoryAdjustmentsView = dynamic(() => import('@/components/views/terminal/views/inventory/InventoryAdjustmentsView'), { ssr: false });
const PhysicalInventoryView = dynamic(() => import('@/components/views/terminal/views/physical_inventory/PhysicalInventoryView'), { ssr: false });
const ValesSalidaView = dynamic(() => import('@/components/views/terminal/views/inventory/ValesSalidaView'), { ssr: false });
// MISIÓN RESOLUCIÓN 11 (2026-10-31): Solicitud de Materiales (SC-2-07).
const MaterialRequestsView = dynamic(() => import('@/components/views/terminal/views/inventory/MaterialRequestsView'), { ssr: false });
// MISIÓN INGRESOS/EGRESOS DE CAJA (2026-10-20): documento Ingreso/Egreso
// (fondo de cambio y otros) — OPERACIÓN → Caja → Ingresos/Egresos.
const IngresosEgresosView = dynamic(() => import('@/components/views/terminal/views/cash_flow/IngresosEgresosView'), { ssr: false });
// MISIÓN FECHAS DE TRABAJO (2026-10-18): centro de control de fechas de trabajo
const WorkDatesView = dynamic(() => import('@/components/views/terminal/views/work_dates/WorkDatesView'), { ssr: false });
const LegalView = dynamic(() => import('@/components/views/terminal/views/legal/LegalView'), { ssr: false });
const SettingsView = dynamic(() => import('@/components/views/terminal/views/settings/SettingsView'), { ssr: false });
const HelpView = dynamic(() => import('@/components/views/terminal/views/help/HelpView'), { ssr: false });
const ProductReceptionView = dynamic(() => import('@/components/views/terminal/views/inventory/ProductReceptionView'), { ssr: false });
const TransferenciasView = dynamic(() => import('@/components/views/terminal/views/transfers/TransferenciasView'), { ssr: false });
const InventoryCountView = dynamic(() => import('@/components/views/terminal/views/inventory_count/InventoryCountView'), { ssr: false });
const CashClosureView = dynamic(() => import('@/components/views/terminal/views/cash_closure/CashClosureView'), { ssr: false });
const StockHistoryView = dynamic(() => import('@/components/views/terminal/views/stock_history/StockHistoryView'), { ssr: false });
const NewsView = dynamic(() => import('@/components/views/terminal/views/rss/NewsView'), { ssr: false });
const RSSManagementView = dynamic(() => import('@/components/views/terminal/views/rss/RSSManagementView'), { ssr: false });
// FIX-GESTION-UNIFICADA (2026-07-13): hub unificado con 3 tabs (Noticias, Vitrina, Tiendas)
const ManagementHubView = dynamic(() => import('@/components/views/terminal/views/management_hub/ManagementHubView'), { ssr: false });
const WikiView = dynamic(() => import('@/components/views/terminal/views/wiki/WikiView'), { ssr: false });
const HealthView = dynamic(() => import('@/components/views/health/HealthView'), { ssr: false });
const UsageMonitoringView = dynamic(() => import('@/components/views/terminal/views/usage_monitoring/UsageMonitoringView'), { ssr: false });
const WorkersView = dynamic(() => import('@/components/views/terminal/views/workers/WorkersView'), { ssr: false });
const ReceptionsHistoryView = dynamic(() => import('@/components/views/terminal/views/receptions/ReceptionsHistoryView'), { ssr: false });
const ProductLabelGenerator = dynamic(() => import('@/components/views/terminal/views/labels/ProductLabelGenerator'), { ssr: false });
const SalesCatalogView = dynamic(() => import('@/components/views/terminal/views/pos/SalesCatalogView'), { ssr: false });
const OfertasView = dynamic(() => import('@/components/views/terminal/views/ofertas/OfertasView'), { ssr: false });
const PurchaseOrdersView = dynamic(() => import('@/components/views/terminal/views/purchase_orders/PurchaseOrdersView'), { ssr: false });
const SalesHubView = dynamic(() => import('@/components/views/terminal/views/sales_hub/SalesHubView'), { ssr: false });
// E-SectionHub (IA Audit): SectionHubView para breadcrumbs que navegan a section hubs.
const SectionHubView = dynamic(() => import('@/components/views/terminal/views/section_hub/SectionHubView'), { ssr: false });
// E-GroupHub (IA Audit): GroupHubView para breadcrumbs que navegan a group hubs (raíz).
const GroupHubView = dynamic(() => import('@/components/views/terminal/views/section_hub/GroupHubView'), { ssr: false });

const FloatingCalculator = dynamic(() => import('@/components/ui/FloatingCalculator').then(m => m.FloatingCalculator), { ssr: false });
const ChatBot = dynamic(() => import('@/components/ui/ChatBot').then(m => m.ChatBot), { ssr: false });
// FIX-CALC-VIEW (2026-07-10): vista integrada de calculadora (modo embedded)
const CalculatorView = dynamic(() => import('@/components/views/terminal/views/calculator/CalculatorView'), { ssr: false });
// FIX-PAYMENT-TRACKING (2026-07-12): dashboard de cuentas por pagar
const AccountsPayableView = dynamic(() => import('@/components/views/terminal/views/accounts_payable/AccountsPayableView'), { ssr: false });
// V2.12.36: Cobros por Antigüedad (espejo de Cuentas por Pagar para cobros)
const AccountsReceivableView = dynamic(() => import('@/components/views/terminal/views/accounts_receivable/AccountsReceivableView'), { ssr: false });
// CAMBIO 2026-10: modal de reporte sustituido por la vista dedicada CashReportView (import dinámico arriba)
// FIX-PRODUCTION (2026-07-12): órdenes de producción y trabajo
const ProductionOrdersView = dynamic(() => import('@/components/views/terminal/views/production_orders/ProductionOrdersView'), { ssr: false });
// MISIÓN CP-FIN (2026-11-13): Vista A — Configuración de Documentos
// (ANÁLISIS → reglas de partida doble y efectos económicos por tipo documental).
const DocumentConfigView = dynamic(() => import('@/components/views/terminal/views/financial_config/DocumentConfigView'), { ssr: false });
// MISIÓN CP-FIN (2026-11-13): Vista B — Estados Financieros (Situación,
// Rendimiento y Dashboard por tienda, sobre el motor de partida doble).
const FinancialStatementsView = dynamic(() => import('@/components/views/terminal/views/financial_statements/FinancialStatementsView'), { ssr: false });
// MISIÓN CP-FIN-SUBMAYOR-001 (2026-11-30): Submayor Contable por
// Movimientos — vista independiente de consulta/auditoría del mayor
// (accesible desde Estados Financieros y deep-link /?view=fin-submayor).
const FinSubmayorView = dynamic(() => import('@/components/views/terminal/views/financial_statements/submayor/SubledgerView'), { ssr: false });
// ADNEGOCIO-UI 2026-11-23 (misión §5): vista analítica «Comparar productos».
const ProductComparisonView = dynamic(() => import('@/components/views/terminal/views/product_comparison/ProductComparisonView'), { ssr: false });
// V1.2: Devoluciones, Clientes, Cotizaciones, Cierre Fiscal
const DevolutionsView = dynamic(() => import('@/components/views/terminal/views/devolutions/DevolutionsView').then(m => ({ default: m.DevolutionsView })), { ssr: false });
const CustomersView = dynamic(() => import('@/components/views/terminal/views/customers/CustomersView').then(m => ({ default: m.CustomersView })), { ssr: false });
// MISIÓN CLASIFICADOR MAESTRO (FASE 3): vista única de terceros por organización
const ClientesProveedoresView = dynamic(() => import('@/components/views/terminal/views/classifier/ClientesProveedoresView').then(m => ({ default: m.ClientesProveedoresView })), { ssr: false });
const QuotationsView = dynamic(() => import('@/components/views/terminal/views/quotations/QuotationsView').then(m => ({ default: m.QuotationsView })), { ssr: false });
const FiscalCloseView = dynamic(() => import('@/components/views/terminal/views/fiscal_close/FiscalCloseView').then(m => ({ default: m.FiscalCloseView })), { ssr: false });
// V2.0: Lotes, Almacenes, ABC (CP-INFRA-002: BankReconciliationView retirado del producto activo)
const LotsView = dynamic(() => import('@/components/views/terminal/views/lots/LotsView').then(m => ({ default: m.LotsView })), { ssr: false });
const WarehousesView = dynamic(() => import('@/components/views/terminal/views/warehouses/WarehousesView').then(m => ({ default: m.WarehousesView })), { ssr: false });
const ABCView = dynamic(() => import('@/components/views/terminal/views/abc_analysis/ABCView').then(m => ({ default: m.ABCView })), { ssr: false });
const CreateProductModal = dynamic(() => import('@/components/modals/CreateProductModal').then(m => m.CreateProductModal), { ssr: false });
const MasterCatalogModal = dynamic(() => import('@/components/modals/MasterCatalogModal').then(m => m.MasterCatalogModal), { ssr: false });
const CommandPalette = dynamic(() => import('@/components/ui/CommandPalette').then(m => m.CommandPalette), { ssr: false });
const SyncConflictModal = dynamic(() => import('@/components/modals/SyncConflictModal').then(m => m.SyncConflictModal), { ssr: false });

// MISIÓN ADN-ENTRADA-BLOQUEO-001 §1 — la secuencia de entrada del shell es UNA
// sola vez por apertura de la aplicación (bandera de módulo): navegar entre
// vistas NO la repite (el shell no remonta); cerrar sesión la rearmará para la
// próxima entrada (el shell desmonta). Con prefers-reduced-motion el CSS de
// globals.css anula la animación y todo queda visible de inmediato.
let appEntryConsumed = false;
function nextShellEntryClass(): string {
  if (appEntryConsumed) return '';
  appEntryConsumed = true;
  return 'adn-entry-active';
}

export default function TerminalShell() {
  const { user, logout, loading, status, updateUser } = useAuthStore();
  const {
    currentView,
    setCurrentView,
    setActiveCostSection,
    setIpvActiveTab,
    sidebarState,
    setSidebarState,
    isHelpReadingMode
  } = useUIStore();
  const queryClient = useQueryClient();
  const [isPending, startTransition] = useTransition();
  const isMobile = useIsMobile();

  // F1 (Drawer/deep-link): en móvil, un deep-link o una recarga NO debe restaurar
  // el drawer abierto con su overlay bloqueante (sidebarState default 'expanded' +
  // persist del store lo restauraban así). Guard de MONTAJE: corre una sola vez
  // cuando isMobile se resuelve true. La decisión vigente de navegación continua
  // (2026-07-22: no cerrar el sidebar al navegar en móvil) queda intacta — esto
  // solo normaliza el estado INICIAL, no la navegación del usuario.
  const mobileDrawerGuardDone = useRef(false);
  useEffect(() => {
    if (!isMobile || mobileDrawerGuardDone.current) return;
    mobileDrawerGuardDone.current = true;
    if (useUIStore.getState().sidebarState !== 'closed') {
      setSidebarState('closed');
    }
  }, [isMobile, setSidebarState]);

  // Monitor if active store is deleted by another admin
  useStoreDeletedMonitor();
  // ADN-ENTRADA-BLOQUEO-001: 5 minutos completos sin interacción → pantalla de
  // bloqueo (MISMA que el botón «Bloquear»). Un único juego de listeners
  // (window), suspendido con pestaña oculta, sin tocar sesión ni formularios.
  // La salida YA NO es por interacción: solo la contraseña validada o el
  // cierre de sesión. Nada se desmonta — el overlay la cubre y el shell queda
  // inert, así la vista/filtros/scroll reaparecen intactos tras desbloquear.
  useIdleScreensaver();
  // Restauración del bloqueo tras recarga + sincronía multi-pestaña + guardia
  // de autenticación (misión §9).
  useLockSession();
  // El shell queda INERT mientras la pantalla de bloqueo está activa: ni foco,
  // ni clics, ni lectores de pantalla alcanzan el contenido protegido.
  const lockActive = useScreensaverStore((s) => s.active);
  // Secuencia de entrada coordinada: una sola vez por apertura (§1).
  const [shellEntryClass] = useState(nextShellEntryClass);
  // F3-T06: detectar tiendas inactivas operativamente (sin ventas/recepciones/movimientos en 30+ días)
  // Solo lo ejecuta el admin; emite notificación proactiva para sugerir pausar tiendas inactivas.
  useStoreInactivityMonitor();
  // F5-T03: trackear tiendas recientes para swipe horizontal en mobile
  const { getNextStore, getPrevStore } = useRecentStores();
  // F5-T03: swipe horizontal para cambiar entre tiendas recientes
  // Solo en mobile y en rutas operativas (no en config/admin)
  const isOperationalRoute = !['stores', 'users', 'roles', 'health', 'audit', 'settings', 'help', 'wiki', 'legal'].includes(currentView);
  useSwipeNavigation({
    onSwipeLeft: async () => {
      const nextId = getNextStore(user?.activeStoreId);
      if (nextId && nextId !== user?.activeStoreId) {
        await switchStore(nextId);
        toast.info('Cambiando a siguiente tienda reciente');
      }
    },
    onSwipeRight: async () => {
      const prevId = getPrevStore(user?.activeStoreId);
      if (prevId && prevId !== user?.activeStoreId) {
        await switchStore(prevId);
        toast.info('Cambiando a tienda anterior');
      }
    },
    enabled: isMobile && isOperationalRoute,
  });
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [showKeyboardHelp, setShowKeyboardHelp] = useState(false);
  // FIX-COSTPRO-LOADING (2026-07-13): trackear cuando la vista está cargando
  // para mostrar "COSTPRO" + tips en el fondo SOLO durante la carga.
  // Estado: true cuando currentView cambia, false después de 800ms.
  const [isViewLoading, setIsViewLoading] = useState(false);
  const [loadedView, setLoadedView] = useState(currentView);
  const nav = useTerminalNavigation(user as any, sidebarSearch);

  // Detectar cambio de vista → mostrar COSTPRO durante la carga
  // FIX-TIMING (2026-07-13): aumentar a 1500ms para que COSTPRO + tips
  // permanezcan visibles un tiempo después de cargada la vista, luego
  // desaparecen con fade-out suave.
  //
  // FIX-ENHANCED-BRANDING-PERSIST (2026-10-12) — segunda causa raíz del texto
  // permanente: el efecto original armaba el timer y seteaba `loadedView` en
  // el MISMO efecto con deps [currentView, loadedView]. Al hacer flush del
  // estado, las deps cambiaban, React ejecutaba el cleanup (clearTimeout) y
  // el re-run salía temprano por `currentView === loadedView` → el timer
  // quedaba cancelado y `isViewLoading` NUNCA volvía a false: el texto
  // «COSTPRO» persistía indefinidamente tras cada navegación (visible solo
  // en dark+enhanced; performance/light lo ocultaban con display:none).
  // Ahora el ciclo son dos efectos: (1) sincroniza loadedView cuando cambia
  // la vista, (2) arma el timer mientras isViewLoading esté activo — si la
  // vista vuelve a cambiar durante la carga, el timer se re-arma con los
  // 1500ms completos para la vista nueva.
  useEffect(() => {
    if (currentView !== loadedView) {
      setIsViewLoading(true);
      setLoadedView(currentView);
    }
  }, [currentView, loadedView]);

  useEffect(() => {
    if (!isViewLoading) return;
    const timer = setTimeout(() => setIsViewLoading(false), 1500);
    return () => clearTimeout(timer);
  }, [isViewLoading, currentView]);

  // GATE 1 §6 — Sincronización URL (?view=&tab=): pushState/popstate/refresh/
  // deep-link sin migrar router. La URL NO autoriza: el guard de renderView +
  // backend/RLS siguen mandando.
  useViewUrlSync();

  // GATE 1 — Fuente única: en dev, detecta destinos muertos en la definición
  // (hace imposible reintroducir los 13 del GATE 0 sin notarlo).
  useEffect(() => {
    assertNavigationIntegrity();
  }, []);

  useKeyboardShortcuts();

  useEffect(() => {
    const handler = () => setShowKeyboardHelp(prev => !prev);
    window.addEventListener('toggle-keyboard-help', handler);
    return () => window.removeEventListener('toggle-keyboard-help', handler);
  }, []);

  // FIX HIGH-004: Calculate isEncargado dynamically (not hardcoded false)
  const isEncargado = user?.role === 'encargado' || user?.role === 'manager' || user?.memberships?.some(m => m.role === 'encargado');

  const { data: allStores = [] } = useStores(
    user?.id || '',
    isAdminLevel(user?.role),
    isEncargado || false
  );

  // FIX HIGH-001: Use consolidated store switcher
  const { switchStore } = useStoreSwitcher();

  // FIX-LOGOUT-SPLASH (2026-10-12): cierre de sesión = UNA sola transición.
  // Antes: logout() + window.location.reload() — el store reactivo ya intercambia
  // el shell por el Landing (HomePageClient está suscrito al auth store), y el
  // reload re-montaba toda la app reactivando el Splash DESPUÉS de que el Landing
  // era visible → transición duplicada Landing→Splash→Landing. El estado
  // en memoria que el reload limpiaba implícitamente (caché de React Query) se
  // limpia aquí explícitamente; el estado persistido (carrito, preferencias de
  // tema/UI) sobrevivía al reload vía localStorage y no se toca.
  const handleLogout = async () => {
    try {
      await userService.logout();
    } catch (error: unknown) {
      logger.warn('DATABASE', '[TERMINALSHELL]_LOGOUT_ERROR_(SILENT):', { data: error })
    } finally {
      logout();
      queryClient.clear();
    }
  };

  // ADN-ENTRADA-BLOQUEO-001 (misión §4): Bloquear = proteger la sesión SIN
  // cerrarla. Inmediato (no espera los 5 minutos de inactividad), desde
  // cualquier vista con el botón disponible; conduce a la MISMA pantalla de
  // bloqueo y al MISMO desbloqueo por contraseña que el bloqueo automático.
  const handleLockNow = useCallback(() => {
    useScreensaverStore.getState().activate();
  }, []);

  // FIX-LOGOUT-SPLASH (2026-10-12): la rama `status === 'unauthenticated' →
  // window.location.reload()` se elimina. Cuando la sesión termina (logout
  // explícito o invalidación desde otro tab), HomePageClient reacciona al auth
  // store y desmonta este shell mostrando el Landing — sin recargar la página.
  //
  // ADNEGOCIO-DATA-PERF-002 (O1): prefetch del KPI del Inicio con la MISMA
  // queryKey que consumirá useDashboardView. Dos correcciones de deduplicación
  // con un solo movimiento:
  //  1. El hover del sidebar (handlePrefetchView) escribía la clave
  //     ['dashboard-kpis', store, false, undefined, undefined] — la vista lee
  //     ['dashboard-kpis', store, false, dateFrom, dateTo] con fechas reales ⇒
  //     el RPC prefetchado NUNCA se leía y el hover disparaba un RPC muerto.
  //  2. El RPC del gate (get_dashboard_kpis) solo arrancaba cuando el chunk
  //     del Inicio terminaba de descargar+montar. Ahora vuela DESDE el montaje
  //     del shell con el MISMO rango que la vista calculará al montar
  //     (getDashboardDateRange('day', hoy) — misma lib compartida), de modo
  //     que DB + red transcurren EN PARALELO con la descarga de chunks: al
  //     montar la vista, StateRenderer abre con la caché ya caliente.
  // Misma RPC, mismos parámetros que la vista enviará — cero cambio de datos,
  // fórmulas ni permisos. Si el usuario cruza la medianoche entre prefetch y
  // montaje la clave difiere y la vista refresca sola (sin daño).
  useEffect(() => {
    if (user?.activeStoreId && status === 'authenticated_valid') {
      const { dateFrom, dateTo } = getDashboardDateRange('day', new Date());
      prefetchDashboardData(queryClient, user.activeStoreId, false, dateFrom, dateTo);
    }
  }, [user?.activeStoreId, status, queryClient]);

  // ADNEGOCIO-DATA-PERF-002 (O3c): el prefetch de productos se aplaza del
  // MONTAJE del shell (donde competía con el gate) al marcador boot-ready;
  // el hover del sidebar (handlePrefetchView) sigue precargando al vuelo.
  // ADNEGOCIO-DATA-PERF-002: el prefetch de productos vuelve a boot-ready (NO
  // a idle): su caché es la que hace rápido el PRIMER salto a POS/Inventario
  // (medido: aplazarlo a idle regresa el nav caliente de Inventario +22%) —
  // es UNA RPC pequeña; el fan-out pesado (notificaciones ×2/tienda) queda en
  // idle.
  const bootSettled = useBootSettled();
  const bootIdle = useBootIdle();
  void bootIdle;
  useEffect(() => {
    if (!bootSettled) return;
    if (user?.activeStoreId && status === 'authenticated_valid') {
      prefetchProducts(queryClient, user.activeStoreId);
    }
  }, [user?.activeStoreId, status, queryClient, bootSettled]);

  // ADNEGOCIO-DATA-PERF-002 (O2/O7): warm-up del chunk del Inicio vía el
  // loader compartido — en la práctica ya está cacheado por el warm-up de
  // HomePageClient (misma URL de chunk); queda como cinturón de seguridad si
  // el shell monta por una ruta sin warm-up (p. ej. navegación directa). No
  // cambia el render ni el orden de montaje (solo calienta el módulo).
  useEffect(() => {
    if (currentView !== 'dashboard') return;
    void loadDashboardView();
  }, [currentView]);

  // Role-based view guard: restrict 'costo' users to cost-related views + resources only
  // COSTPRO 4 (fix/usuarios-en-desarrollo-admin): wiki/academy/legal salen de
  // esta lista — la sección EN DESARROLLO es admin-only y el guard
  // isViewAllowedForRole (líneas abajo) les niega el acceso igualmente;
  // mantenerlas aquí contradiría la nueva regla y forzaría un bucle de
  // redirección para el rol costo.
  const COSTO_ALLOWED_VIEWS: ViewType[] = ['cost-sheets', 'help'];
  useEffect(() => {
    if (user?.role === 'costo' && !COSTO_ALLOWED_VIEWS.includes(currentView)) {
      setCurrentView('cost-sheets');
    }
  }, [user, currentView, setCurrentView]);

  if (loading) {
    return (
      // FIX-SCROLL-DESKTOP (2026-10): h-full — el shell vive dentro del frame de
      // CyberShell (p-2 + borde en ≥sm); h-screen excedía el viewport en 18px y
      // provocaba scroll documental innecesario en escritorio.
      <div className="h-full w-full bg-background">
        <ViewLoadingSplash label="ADNegocio" showTips={false} />
      </div>
    );
  }

  if (!user) return null;

  const handleViewChange = (view: ViewType) => {
    const route = getNavigationRoute(view as string);

    if (route && route.type === 'module') {
      startTransition(() => {
        setCurrentView(route.view as ViewType);
        if (route.view === 'ipv') {
          setIpvActiveTab(route.tab);
        } else if (route.view === 'cost-sheets') {
          setActiveCostSection(route.tab);
        }
      });
    } else {
      startTransition(() => {
        setCurrentView(view);
      });
    }

    // CP-UX-NAVIGATION-POS-REPAIR-001 (2026-11-24): el cierre del drawer en
    // móvil al navegar a una vista funcional concreta ahora vive en el propio
    // Sidebar (handleNavClick / breadcrumb / perfil), para poder distinguir
    // hoja funcional (cerrar) de sección raíz (permanecer abierto mostrando
    // sus opciones secundarias). Aquí solo se resuelve la ruta de la vista.
    // Los cierres siguen existiendo también vía: backdrop, X del sidebar y
    // hamburger del Header (apertura).
  };

  const handlePrefetchView = (view: ViewType) => {
    if (!user?.activeStoreId) return;

    switch (view) {
      case 'pos':
      case 'inventory':
        prefetchProducts(queryClient, user.activeStoreId);
        break;
      case 'sales':
        prefetchTransactions(queryClient, user.activeStoreId, isAdminLevel(user.role));
        break;
      case 'dashboard':
      case 'store-dashboard': {
        // REMEDIACIÓN (fix/dashboard-active-store): el Dashboard es store-scoped
        // para todos los roles — sin rama admin (p_store_id nunca NULL aquí).
        // ADNEGOCIO-DATA-PERF-002: con fechas REALES de la lib compartida —
        // antes undefined/undefined producía una clave que la vista jamás leía
        // (RPC de hover muerto + sin caché compartida con la vista).
        const { dateFrom, dateTo } = getDashboardDateRange('day', new Date());
        prefetchDashboardData(queryClient, user.activeStoreId, false, dateFrom, dateTo);
        break;
      }
      case 'audit':
        prefetchAuditLogs(queryClient, { storeIds: [user.activeStoreId] });
        break;
      case 'recepcion':
        prefetchReceptions(queryClient, user.activeStoreId, isAdminLevel(user.role));
        break;
    }
  };

  const renderView = (view: ViewType) => {
    // GATE 1.1 — CONTRATO: renderView consume ViewId (string). Un objeto aquí
    // renderizaba `La vista "[object Object]"` (bug GATE 1: estado persistido
    // envenenado re-inyectado en la rehidratación). Con el guard del store
    // (persist merge) esto es inalcanzable; queda como última línea defensiva:
    // jamás se coerciona el objeto a string — se diagnostica y se ofrece
    // vuelta al Dashboard. El fallback para strings desconocidos se mantiene.
    if (isViewIdContractViolation(view)) {
      if (process.env.NODE_ENV !== 'production') {
        console.error(
          '[NAVIGATION] Invalid navigation target: expected ViewId string, received object. (consumer: TerminalShell.renderView)',
          { received: view }
        );
      }
      return (
        <div className="flex flex-col items-center justify-center py-24 text-center gap-6">
          <div className="w-16 h-16 rounded-full bg-muted/50 flex items-center justify-center">
            <span className="text-2xl font-black text-muted-foreground">?</span>
          </div>
          <div className="space-y-2">
            <h3 className="text-xl font-black uppercase tracking-tight">Módulo No Disponible</h3>
            <p className="text-muted-foreground text-sm max-w-md mx-auto">
              La vista solicitada no es válida (violación del contrato de navegación).
            </p>
            <p className="text-muted-foreground/70 text-xs max-w-md mx-auto">
              Vuelve al Dashboard para continuar.
            </p>
          </div>
          <button
            onClick={() => setCurrentView('dashboard')}
            className="px-6 py-2.5 bg-primary text-primary-foreground font-bold rounded-xl hover:opacity-90 transition-opacity text-xs uppercase tracking-widest"
          >
            Ir al Dashboard
          </button>
        </div>
      );
    }
    // FIX (2026-07-15): Guard de autorización por rol.
    // Si el usuario no tiene permiso para ver esta vista (según allowedRoles
    // del sidebar), redirige al dashboard en vez de renderizarla.
    // Esto protege contra acceso directo via setCurrentView o URL.
    if (!isViewAllowedForRole(view, user?.role)) {
      console.warn(`[TerminalShell] Access denied to view "${view}" for role "${user?.role}". Redirecting to dashboard.`);
      return (
        <ViewErrorBoundary viewName="Acceso Denegado">
          <div className="flex flex-col items-center justify-center py-24 gap-4 text-center">
            <div className="w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center">
              <span className="text-3xl">🔒</span>
            </div>
            <h2 className="text-xl font-black uppercase tracking-widest text-foreground">Acceso Denegado</h2>
            <p className="text-sm text-muted-foreground max-w-md">
              No tienes permisos para acceder a esta sección. Contacta al administrador si crees que es un error.
            </p>
            <button
              onClick={() => setCurrentView('dashboard')}
              className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-black uppercase tracking-widest hover:bg-primary/90 min-h-[44px]"
            >
              Volver al Inicio
            </button>
          </div>
        </ViewErrorBoundary>
      );
    }
    switch (view) {
        case 'dashboard': return <ViewErrorBoundary viewName="Inicio"><AICommandCenterView /></ViewErrorBoundary>;
        // MISIÓN CENTRO DE INTELIGENCIA (2026-11-23): 'store-dashboard' ES la
        // entrada "Dashboard" del menú — ahora en la sección ANÁLISIS (Inicio →
        // Análisis → Dashboard, ubicación oficial y centralizada). Responde a
        // la tienda activa para todos los roles y monta el CENTRO DE
        // INTELIGENCIA EMPRESARIAL (BiDashboardView): módulos Resumen
        // ejecutivo + Análisis de ventas con arquitectura de registro abierta
        // a dashboards futuros. El viewName refleja el label de menú real.
        case 'store-dashboard': return <ViewErrorBoundary viewName="Dashboard"><DashboardView /></ViewErrorBoundary>;
        case 'pos': return <ViewErrorBoundary viewName="Vender"><POSView /></ViewErrorBoundary>;
        case 'sales_catalog': return <ViewErrorBoundary viewName="Tabla de Venta"><SalesCatalogView /></ViewErrorBoundary>;
        case 'sales': return <ViewErrorBoundary viewName="Historial de Ventas"><SalesHistoryView /></ViewErrorBoundary>;
        case 'users': return <ViewErrorBoundary viewName="Usuarios"><UsersManagementView /></ViewErrorBoundary>;
        case 'organizations': return <ViewErrorBoundary viewName="Organizaciones"><OrganizationsView /></ViewErrorBoundary>;
        // CP-UX-ORG-STORES-002: página dedicada de la organización seleccionada
        // (contexto org+tab espejado en la URL por useViewUrlSync).
        case 'organization-detail': return <ViewErrorBoundary viewName="Organización"><OrganizationAdminPage /></ViewErrorBoundary>;
        case 'roles': return <ViewErrorBoundary viewName="Roles"><RolesManagementView /></ViewErrorBoundary>;
        case 'stores': return <ViewErrorBoundary viewName="Tiendas"><StoresManagementView /></ViewErrorBoundary>;
        case 'storefront-config': return <ViewErrorBoundary viewName="Vitrina Pública"><StorefrontConfigView /></ViewErrorBoundary>;
        case 'audit': return <ViewErrorBoundary viewName="Auditoría"><AuditGlobalView /></ViewErrorBoundary>;
        case 'inventory': return <ViewErrorBoundary viewName="Inventario"><InventoryView /></ViewErrorBoundary>;
        case 'catalog': return <ViewErrorBoundary viewName="Catálogo"><CatalogView /></ViewErrorBoundary>;
        case 'cost-sheets': return <ViewErrorBoundary viewName="Fichas de Costo"><CostSheetView /></ViewErrorBoundary>;
        case 'reports': return <ViewErrorBoundary viewName="Reportes"><ReportsView /></ViewErrorBoundary>;
        case 'exchange-intelligence': return <ViewErrorBoundary viewName="Inteligencia Cambiaria"><ExchangeIntelligenceView /></ViewErrorBoundary>;
        case 'received-services': return <ViewErrorBoundary viewName="Servicios Recibidos"><ReceivedServicesView /></ViewErrorBoundary>;
        case 'services-vs-sales': return <ViewErrorBoundary viewName="Análisis de Servicios vs. Ventas"><ServicesVsSalesView /></ViewErrorBoundary>;
        case 'ipv': return <ViewErrorBoundary viewName="IPV"><IPVView /></ViewErrorBoundary>;
        case 'inventory_adjustments': return <ViewErrorBoundary viewName="Ajustes de Inventario"><InventoryAdjustmentsView /></ViewErrorBoundary>;
        // MÓDULO DE INVENTARIO FÍSICO (misión 2026-10-23): conteos por tienda y
        // fecha de corte, hojas PDF (con teóricas o ciegas), importación Excel,
        // conciliación y ajustes documentales vinculados.
        case 'physical_inventory': return <ViewErrorBoundary viewName="Inventario Físico"><PhysicalInventoryView /></ViewErrorBoundary>;
        case 'solicitud_materiales': return <ViewErrorBoundary viewName="Solicitud de Materiales"><MaterialRequestsView /></ViewErrorBoundary>;
        case 'vales_salida': return <ViewErrorBoundary viewName="Vales de Salida"><ValesSalidaView /></ViewErrorBoundary>;
        // MISIÓN FECHAS DE TRABAJO: OPERACIÓN → Control operativo → Fechas de trabajo
        case 'work_dates': return <ViewErrorBoundary viewName="Fechas de trabajo"><WorkDatesView /></ViewErrorBoundary>;
        case 'legal': return <ViewErrorBoundary viewName="Legal"><LegalView /></ViewErrorBoundary>;
        case 'settings': return <ViewErrorBoundary viewName="Ajustes"><SettingsView /></ViewErrorBoundary>; // F4 (IA-F03): nombre alineado al label de menú "Ajustes"
        case 'help': return <ViewErrorBoundary viewName="Ayuda"><HelpView /></ViewErrorBoundary>;
        // F4 (IA-F07): cancelar Nueva Recepción restaura el contexto RECEPCIONES
        // (view 'reception_list'), no Inventario. Ambas entradas al flujo — la
        // tarjeta "Nueva" del hub Recepciones y la acción de palette "Nueva
        // Recepción" — pertenecen al dominio Recepciones; aterrizar en Inventario
        // perdía el contexto del Journey D (auditoría F4 §10).
        case 'recepcion': return <ViewErrorBoundary viewName="Recepción"><ProductReceptionView onCancel={() => setCurrentView('reception_list')} /></ViewErrorBoundary>;
        case 'transferencias': return <ViewErrorBoundary viewName="Transferencias"><TransferenciasView /></ViewErrorBoundary>;
        case 'inventory_count': return <ViewErrorBoundary viewName="Venta por Conteo"><InventoryCountView /></ViewErrorBoundary>;
        case 'cash': return <ViewErrorBoundary viewName="Caja"><CashClosureView /></ViewErrorBoundary>;
        // MISIÓN INGRESOS/EGRESOS 2026-10-20: documentos de entrada/salida de
        // efectivo (constitución/reposición/devolución del fondo de cambio).
        case 'ingresos_egresos': return <ViewErrorBoundary viewName="Ingresos/Egresos"><IngresosEgresosView /></ViewErrorBoundary>;
        case 'history': return <ViewErrorBoundary viewName="Historial de Stock"><StockHistoryView /></ViewErrorBoundary>;
        case 'news': return <ViewErrorBoundary viewName="Noticias"><NewsView /></ViewErrorBoundary>;
        case 'rss_management': return <ViewErrorBoundary viewName="Gestión RSS"><RSSManagementView /></ViewErrorBoundary>;
        // FIX-GESTION-UNIFICADA (2026-07-13): hub con 3 tabs (Noticias, Vitrina, Tiendas)
        case 'management-hub': return <ViewErrorBoundary viewName="Gestión"><ManagementHubView /></ViewErrorBoundary>;
        case 'wiki': return <ViewErrorBoundary viewName="Wiki"><WikiView /></ViewErrorBoundary>;
        case 'health': return <ViewErrorBoundary viewName="Salud del Sistema"><HealthView /></ViewErrorBoundary>;
        case 'usage-monitoring': return <ViewErrorBoundary viewName="Monitoreo de Uso"><UsageMonitoringView /></ViewErrorBoundary>;
        case 'workers': return <ViewErrorBoundary viewName="Trabajadores y Comisiones"><WorkersView /></ViewErrorBoundary>;
        case 'reception_list': return <ViewErrorBoundary viewName="Recepciones"><ReceptionsHistoryView /></ViewErrorBoundary>; // F4 (IA-F06): alineado al label de menú
        case 'labels': return <ViewErrorBoundary viewName="Etiquetas"><ProductLabelGenerator /></ViewErrorBoundary>;
        case 'ofertas': return <ViewErrorBoundary viewName="Ofertas"><OfertasView /></ViewErrorBoundary>;
        case 'purchase-orders': return <ViewErrorBoundary viewName="Órdenes de Compra"><PurchaseOrdersView /></ViewErrorBoundary>;
        case 'sales-hub': return <ViewErrorBoundary viewName="Ventas"><SalesHubView /></ViewErrorBoundary>;
        // E-GroupHub (IA Audit): group IDs como vistas válidas — renderizan GroupHubView.
        // Al hacer clic en un grupo raíz del breadcrumb (ej: "OPERACIÓN"), navega
        // a una vista overview con tarjetas de todos los submenus/items del grupo.
        // GATE 1: ids nuevos de la arquitectura + legacy por compatibilidad.
        case 'operacion':
        // MISIÓN 2026-11-13: sección «RECURSOS HUMANOS» (Trabajadores y
        // Comisiones trasladado desde OPERACIÓN — mismo ViewType 'workers').
        case 'recursos-humanos':
        case 'analisis':
        case 'sistema':
        case 'ayuda':
        case 'desarrollo':
        case 'costos':
        case 'tienda':
        case 'ipv_module':
        case 'otros':
        case 'administracion':
        case 'recursos':
          return <ViewErrorBoundary viewName="Módulo"><GroupHubView groupId={view} /></ViewErrorBoundary>;
        // E-SectionHub (IA Audit): submenu wrapper IDs ahora renderizan SectionHubView.
        // Antes: redirigían al primer hijo (confuso — el usuario perdía contexto).
        // Ahora: muestran vista overview estilo Odoo con tarjetas de todas las opciones.
        // El breadcrumb puede navegar a estos section hubs al hacer clic en un ancestro.
        // IPV y Costos submenus redirigen internamente desde SectionHubView (porque ya
        // tienen tabs internas y duplicar tarjetas sería redundante).
        case 'punto_venta':
        case 'ventas': // CAMBIO 4: hub "Ventas" (Vender + Opciones) — wayfinding
        // MISIÓN INGRESOS/EGRESOS 2026-10-20: hub "Caja" (Caja + Ingresos/Egresos)
        // CP-NAV-FINANCE-REORGANIZATION-001 (2026-11-25): el hub se RENOMBRA a
        // FINANZAS (id 'finanzas'; 'caja' se conserva para deep-links legacy —
        // la URL se normaliza vía LEGACY_VIEW_ALIASES antes de llegar aquí).
        case 'finanzas':
        case 'caja':
        case 'almacen_gestion':
        case 'almacen_operaciones':
        case 'costo':
        case 'redes':
        case 'analitica':
        // MISIÓN FECHAS DE TRABAJO (2026-10-18): hub «Control operativo»
        case 'control_operativo':
        case 'ipv_reporting':
        case 'ipv_operaciones':
        case 'ipv_datos':
        case 'ipv_procesamiento':
        case 'ipv_avanzado':
        case 'cost_views':
        case 'cost_gen':
        case 'cost_templates':
        case 'cost_tools':
          return <ViewErrorBoundary viewName="Sección"><SectionHubView submenuId={view} /></ViewErrorBoundary>;
        case 'chat': return <ViewErrorBoundary viewName="Chat con Darian"><ChatBotView /></ViewErrorBoundary>;
        // FIX-CALC-VIEW (2026-07-10): vista integrada de calculadora
        case 'calculator': return <ViewErrorBoundary viewName="Calculadora"><CalculatorView /></ViewErrorBoundary>;
        // FIX-PAYMENT-TRACKING (2026-07-12): dashboard de cuentas por pagar
        case 'accounts-payable':
        case 'accounts_payable': return <ViewErrorBoundary viewName="Cuentas por Pagar"><AccountsPayableView /></ViewErrorBoundary>;
        case 'accounts_receivable': return <ViewErrorBoundary viewName="Cobros por Antigüedad"><AccountsReceivableView /></ViewErrorBoundary>;
        // CAMBIO 2026-10: reporte de entrega como VISTA dedicada (antes overlay modal)
        case 'cash_report': return <ViewErrorBoundary viewName="Reporte de Entrega"><CashReportView /></ViewErrorBoundary>;
        // MISIÓN 2026-10-16 (IPV): ingresos por ventas con conciliación de inventario
        case 'ipv_ventas': return <ViewErrorBoundary viewName="IPV — Ingresos por Ventas"><IpvVentasView /></ViewErrorBoundary>;
        // MISIÓN 2026-11-09 (CP-SALES-PRICE-LIST-001): listado de precios (solo lectura)
        case 'listado-precios': return <ViewErrorBoundary viewName="Listado de precios"><PriceListView /></ViewErrorBoundary>;
        // FIX-PRODUCTION (2026-07-12): órdenes de producción y trabajo
        case 'production-orders': return <ViewErrorBoundary viewName="Órdenes de Producción"><ProductionOrdersView /></ViewErrorBoundary>;
        // MISIÓN CP-FIN (2026-11-13): Vista A — Configuración de Documentos
        case 'document-config': return <ViewErrorBoundary viewName="Configuración de Documentos"><DocumentConfigView /></ViewErrorBoundary>;
        // MISIÓN CP-FIN (2026-11-13): Vista B — Estados Financieros
        case 'financial-statements': return <ViewErrorBoundary viewName="Estados Financieros"><FinancialStatementsView /></ViewErrorBoundary>;
        // MISIÓN CP-FIN-SUBMAYOR-001: Submayor Contable por Movimientos
        case 'fin-submayor': return <ViewErrorBoundary viewName="Submayor Contable"><FinSubmayorView /></ViewErrorBoundary>;
        // ADNEGOCIO-UI (misión §5): comparación comercial de productos (acceso desde el velocímetro del Inicio).
        case 'product-comparison': return <ViewErrorBoundary viewName="Comparar productos"><ProductComparisonView /></ViewErrorBoundary>;
        // V1.2: Devoluciones, Clientes CRM, Cotizaciones, Cierre Fiscal
        case 'devolutions': return <ViewErrorBoundary viewName="Devoluciones"><DevolutionsView /></ViewErrorBoundary>;
        case 'customers': return <ViewErrorBoundary viewName="Clientes"><CustomersView /></ViewErrorBoundary>;
        // MISIÓN CLASIFICADOR MAESTRO (FASE 3): Clientes y Proveedores (maestro por organización)
        case 'clientes-proveedores': return <ViewErrorBoundary viewName="Clientes y Proveedores"><ClientesProveedoresView /></ViewErrorBoundary>;
        case 'quotations': return <ViewErrorBoundary viewName="Cotizaciones"><QuotationsView /></ViewErrorBoundary>;
        case 'fiscal-close': return <ViewErrorBoundary viewName="Cierre Fiscal"><FiscalCloseView /></ViewErrorBoundary>;
        // V2.0: Lotes, Almacenes, ABC (CP-INFRA-002: Conciliación Bancaria retirada)
        case 'lots': return <ViewErrorBoundary viewName="Lotes"><LotsView /></ViewErrorBoundary>;
        case 'warehouses': return <ViewErrorBoundary viewName="Almacenes"><WarehousesView /></ViewErrorBoundary>;
        case 'abc-analysis': return <ViewErrorBoundary viewName="ABC"><ABCView /></ViewErrorBoundary>;
        case 'costeo-dinamico': return <ViewErrorBoundary viewName="Costeo Dinámico"><CosteoDinamicoView /></ViewErrorBoundary>;
        case 'estructura-costo': return <ViewErrorBoundary viewName="Estructura de Costo"><EstructuraCostoView /></ViewErrorBoundary>;
        case 'whatsapp-config': return <ViewErrorBoundary viewName="WhatsApp Config"><WhatsAppConfigView /></ViewErrorBoundary>;
        case 'whatsapp-conversations': return <ViewErrorBoundary viewName="WhatsApp Conversaciones"><WhatsAppConversationsView /></ViewErrorBoundary>;
        case 'whatsapp-invitations': return <ViewErrorBoundary viewName="WhatsApp Invitaciones"><WhatsAppInvitationsView /></ViewErrorBoundary>;
        case 'whatsapp-dashboard': return <ViewErrorBoundary viewName="WhatsApp Dashboard"><WhatsAppDashboardView /></ViewErrorBoundary>;
        case 'whatsapp-group': return <ViewErrorBoundary viewName="WhatsApp Grupo"><WhatsAppGroupView /></ViewErrorBoundary>;
        // FIX-SOCIAL-HUB (2026-07-04): hubs unificados con tabs internos
        case 'whatsapp-hub': return <ViewErrorBoundary viewName="WhatsApp"><WhatsAppHubView /></ViewErrorBoundary>;
        case 'telegram-hub': return <ViewErrorBoundary viewName="Telegram"><TelegramHubView /></ViewErrorBoundary>;
        // Fase T5: Telegram Bot
        case 'telegram-config': return <ViewErrorBoundary viewName="Telegram Config"><TelegramConfigView /></ViewErrorBoundary>;
        case 'telegram-conversations': return <ViewErrorBoundary viewName="Telegram Conversaciones"><TelegramConversationsView /></ViewErrorBoundary>;
        case 'telegram-invitations': return <ViewErrorBoundary viewName="Telegram Invitaciones"><TelegramInvitationsView /></ViewErrorBoundary>;
        case 'telegram-dashboard': return <ViewErrorBoundary viewName="Telegram Dashboard"><TelegramDashboardView /></ViewErrorBoundary>;
        case 'telegram-group': return <ViewErrorBoundary viewName="Telegram Grupo"><TelegramGroupView /></ViewErrorBoundary>;
        // GATE 1 §1: alias técnico — 'occ' se normaliza a 'dashboard' en el
        // store; este case es inalcanzable y renderiza la home única.
        case 'occ': return <ViewErrorBoundary viewName="Inicio"><AICommandCenterView /></ViewErrorBoundary>;
        default: {
          // E-Fix (IA Audit): default "Módulo No Disponible".
          // El breadcrumb muestra el path completo hasta la vista inexistente
          // (ej: "Inicio > ? > Módulo No Disponible") para que el usuario tenga
          // contexto de dónde está y pueda volver con el botón "Ir al Dashboard"
          // o usando el breadcrumb.
          return (
            <div className="flex flex-col items-center justify-center py-24 text-center gap-6">
              <div className="w-16 h-16 rounded-full bg-muted/50 flex items-center justify-center">
                <span className="text-2xl font-black text-muted-foreground">?</span>
              </div>
              <div className="space-y-2">
                <h3 className="text-xl font-black uppercase tracking-tight">Módulo No Disponible</h3>
                <p className="text-muted-foreground text-sm max-w-md mx-auto">
                  La vista <code className="px-1.5 py-0.5 bg-muted rounded text-xs font-mono">{String(view)}</code> no está implementada aún.
                </p>
                <p className="text-muted-foreground/70 text-xs max-w-md mx-auto">
                  Si llegaste aquí desde un enlace externo, es posible que la vista haya sido renombrada o eliminada. Vuelve al Dashboard para continuar.
                </p>
              </div>
              <button
                onClick={() => setCurrentView('dashboard')}
                className="px-6 py-2.5 bg-primary text-primary-foreground font-bold rounded-xl hover:opacity-90 transition-opacity text-xs uppercase tracking-widest"
              >
                Ir al Dashboard
              </button>
            </div>
          );
        }
    }
  };

  const renderActiveView = () => {
    return <NoStoreGuard>{renderView(currentView)}</NoStoreGuard>;
  };

  // CP-SIDEBAR-RESTORATION-001 (2026-11-24): el menú es un ÍTEM EN FLUJO del
  // flex-row raíz (Sidebar `relative h-full shrink-0`): su ancho transiciona y
  // el contenido se desplaza solo. NO hay padding compensatorio (pl-*), ni
  // backdrop en desktop, ni superposición — los Estados A/B/C y el eje
  // FIJO/TEMPORAL fueron eliminados. En móvil el drawer sigue siendo temporal.
  const sidebarIsMobileDrawer = isMobile && sidebarState !== 'closed';

  return (
    <>
    {/* MISIÓN ADN-ENTRADA-BLOQUEO-001 §9: el fragmento separa el shell (inerte
        durante el bloqueo) de la pantalla de bloqueo (fija, opaca, interactiva).
        `inert` anula foco/clic/AT de TODO el contenido protegido — no se puede
        saltar el bloqueo por navegación ni teclado. */}
    {/* FIX-SCROLL-DESKTOP (2026-10): h-full en vez de h-screen/h-dvh. El contenedor
        definitivo de altura lo da HomePageClient (h-dvh) envolviendo a CyberShell;
        el frame añade p-2+borde en ≥sm — usar 100vh aquí sumaba 18px al documento.
        ADN-ENHANCED-AMBIENT-001: `relative isolate` — contexto de apilamiento
        propio para la capa de luces ambientales (z-0) bajo sidebar y main (z-10). */}
    <div
      inert={lockActive || undefined}
      className={cn(
        'h-full flex relative isolate bg-background text-foreground max-w-full overflow-hidden',
        shellEntryClass
      )}>
      {/* Skip Navigation — WCAG 2.4.1 */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:px-6 focus:py-3 focus:bg-primary focus:text-primary-foreground focus:font-bold focus:rounded-xl focus:text-xs focus:uppercase focus:tracking-widest focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-primary/50"
      >
        Saltar al contenido
      </a>
      {/* ADN-ENHANCED-AMBIENT-001 (PARTE 2) — DOS halos estáticos globales
          (sup-izq verde · inf-der neutro), solo dark+enhanced, detrás de todo
          el contenido, sin interceptar interacciones; persisten entre vistas
          (no se reinician ni cambian de posición al navegar). */}
      <AdnAmbientLights />
      {/* En modo lectura de ayuda, ocultamos el Sidebar global para tener pantalla completa. */}
      {!isHelpReadingMode && (
        <Sidebar
          onViewChange={handleViewChange}
          onLogout={handleLogout}
          onLock={handleLockNow}
          onPrefetchView={handlePrefetchView}
        />
      )}

      <main id="main-content" className={cn(
        "flex-1 h-full flex flex-col min-w-0 transition-[padding-left,padding-right] duration-300 cubic-bezier(0.4,0,0.2,1) overflow-x-hidden overflow-y-hidden z-10",
        // CP-SIDEBAR-RESTORATION-001: sin padding-left compensatorio — el
        // desplazamiento lo produce el propio ancho del Sidebar en flujo.
      )} role="main">
        {/* En modo lectura de ayuda, ocultamos el Header global para tener pantalla limpia. */}
        {!isHelpReadingMode && (
          <Header
            onOpenMobileSidebar={() => setSidebarState('expanded')}
            currentView={currentView}
            navigationItems={nav.navigationItems}
            onViewChange={handleViewChange}
            user={user as any}
            allStores={allStores}
            handleSetActiveStore={switchStore}
            onLogout={handleLogout}
            onLock={handleLockNow}
          />
        )}

        {!isHelpReadingMode && (
          <div data-entry="breadcrumb" className="adn-entry">
            <NavigationBreadcrumb className="px-3 sm:px-4 pt-3 pb-0 shrink-0" />
          </div>
        )}

        <div data-entry="content" className={cn(
          "adn-entry relative flex-1 min-h-0 overflow-x-hidden terminal-content scrollbar-thin scrollbar-thumb-muted scrollbar-track-transparent",
          // Fix header: las vistas de chat (conversaciones) gestionan su propio scroll
          // interno y necesitan ocupar todo el espacio disponible.
          (currentView === 'telegram-conversations' ||
           currentView === 'whatsapp-conversations')
            ? "overflow-y-hidden p-0"
            : currentView === 'help'
              ? "overflow-y-auto p-0"
              // FIX-SCROLL-DESKTOP (2026-10): pb pequeño en ≥sm. El padding grande
              // (pb-24/pb-28) compensaba el MobileTabBar (sm:hidden); en tablet/escritorio
              // era espacio muerto que forzaba scroll sin utilidad. En móvil se conserva.
              : "overflow-y-auto px-3 sm:px-4 pt-0 pb-24 sm:pb-6"
        )}>
          <ParticleBackground viewId={currentView} showLoadingBranding={isViewLoading} />
          <Suspense fallback={
            <ViewLoadingSplash
              label={currentView === 'cost-sheets' ? 'Fichas de Costo' : String(currentView).replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
              showTips={currentView === 'cost-sheets' || currentView === 'ipv'}
            />
          }>
            {/* PERF-ADN-MOBILE-001: mode="wait" — popLayout mide el layout y
                posiciona en absolute el árbol SALIENTE en CADA cambio de vista
                (tarea larga de 1.9–2.6s en CPU 4× con ~50 botones montados),
                encareciendo el cierre de la hoja «Más» + switch. "wait"
                encadena salida→entrada sin medir el árbol saliente (fade de
                0.15s conservado). */}
            <AnimatePresence mode="wait">
              <motion.div
                key={currentView}
                // PERF-ADN-MOBILE-001: marcador de contenido utilizable por vista
                // (scripts/perf/measure-mobile.js). El motion.div vive DENTRO del
                // Suspense → solo se pinta cuando el chunk de la vista cargó y
                // montó (la raíz sustituye al fallback). 'dashboard' se excluye:
                // su marcador es data-gated (KPIs cargados, no solo el shell) y
                // vive en DashboardViewImpl (data-perf-marker="dashboard-ready").
                data-perf-marker={currentView === 'dashboard' ? undefined : `${currentView}-ready`}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15, ease: [0.25, 0.1, 0.25, 1] as any }}
                className={cn(
                  "mx-auto w-full",
                  // Fix header: las vistas de chat (conversaciones) usan h-full y necesitan
                  // que el wrapper también tenga h-full para que la cadena de alturas
                  // conecte hasta el main.
                  (currentView === 'telegram-conversations' ||
                   currentView === 'whatsapp-conversations' ||
                   // AI COMMAND CENTER: Inicio (chat embebido) necesita la cadena
                   // de alturas completa hasta el main, como las vistas de chat.
                   currentView === 'dashboard' ||
                   currentView === 'store-dashboard') ? "h-full max-w-none" : "",
                  // POS-3a: POS necesita full-width porque ahora tiene un sidebar derecha
                  // fixed (carrito). max-w-7xl dejaría demasiado espacio muerto a la derecha.
                  (currentView === 'cost-sheets' || currentView === 'ipv' || currentView === 'pos') ? "max-w-none" : "max-w-7xl"
                )}
              >
                <ChunkErrorBoundary chunkName={String(currentView)}>
                  <MobileSafeContainer>
                    {renderActiveView()}
                  </MobileSafeContainer>
                </ChunkErrorBoundary>
              </motion.div>
            </AnimatePresence>
          </Suspense>
        </div>
      </main>

      {/* Backdrop del drawer móvil (§7): panel temporal sobre el contenido.
          CP-SIDEBAR-RESTORATION-001: en desktop NO hay backdrop — el menú es
          parte del layout y jamás se superpone ni se cierra por clic externo. */}
      <AnimatePresence>
        {sidebarIsMobileDrawer && (
          <motion.div
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-30"
            aria-hidden="true" /* FIX-ACC-009 */
            onClick={() => setSidebarState('closed')}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          />
        )}
      </AnimatePresence>

      <CreateProductModal />
      <MasterCatalogModal />
      <CommandPalette />
      <KeyboardShortcutsModal open={showKeyboardHelp} onOpenChange={setShowKeyboardHelp} />
      {/* F5-T02: ChatBot y FloatingCalculator solo en desktop — en mobile están integrados en el tab bar / sheet "Más" */}
      {/* Fix: ocultar ChatBot en vistas de chat (Telegram/WhatsApp Conversations) porque estorba el input de mensajes */}
      {/* AI COMMAND CENTER: oculto también en Inicio ('dashboard') — Darian ya está
          embebido allí como protagonista; el flotante duplicaría la capacidad (GATE 20.7).
          En todas las demás vistas el flotante sigue disponible como acceso rápido. */}
      {currentView !== 'pos' && currentView !== 'help' &&
       currentView !== 'telegram-conversations' && currentView !== 'whatsapp-conversations' &&
       currentView !== 'dashboard' &&
       !isMobile && <ChatBot />}
      {/* FIX-CALC-PRO (2026-07-10): FloatingCalculator ahora disponible TAMBIÉN en POS.
          Antes estaba gateado con currentView !== "pos". Como ahora tiene desglose de
          billetes integrado, es útil en el checkout. Solo se oculta en mobile.
          FIX-CALC-VIEW (2026-07-10): ocultar modal flotante cuando la vista activa
          es 'calculator' (ya está renderizada como vista integrada embedded). */}
      {currentView !== 'calculator' && !isMobile && <FloatingCalculator />}

      {/* B4: ScrollToTop montado en el shell — escucha .terminal-content scroll */}
      <ScrollToTop />

      {/* F5-T02: Tab bar inferior fija para mobile — reemplaza el sidebar en <768px */}
      <MobileTabBar
        navigationItems={nav.navigationItems}
        currentView={currentView}
        onViewChange={handleViewChange}
      />

      {/* NOTA: HelpFloatingButton removido — se superponía con ChatBot (ambos en bottom-right).
          El acceso a ayuda ya está disponible desde el botón "?" del Header global. */}

      {/* MISIÓN ADN-LANDING-LOCK-002 (§8): host ÚNICO de portales de la app —
          como último hijo del div raíz inertizado, todo lo que la app portaliza
          (FAB/SpeedDial, CommandPalette, POSPortalModal, Radix) hereda el
          `inert` del bloqueo y queda bajo el overlay (isolate del shell). */}
      <LockPortalHost />

    </div>

    {/* ADN-ENTRADA-BLOQUEO-001 (§4/§5): pantalla de bloqueo — FUERA del árbol
        inerte (debe recibir foco/teclado para el desbloqueo). Capa opaca
        instantánea + NÚCLEO ADN como salvapantallas; desmontaje al desbloquear
        libera la GPU del núcleo. */}
    <ScreensaverOverlay />
    </>
  );
}
