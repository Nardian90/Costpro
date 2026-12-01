'use client';

import React, { useState, useMemo } from 'react';
import {
  Menu,
  X,
  ChevronDown,
  BuildingIcon,
  Check,
  LockKeyhole,
  User,
  Settings,
  LogOut,
  Search
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ThemeToggle } from '@/components/ThemeToggle';
import { SyncConflictModal } from '@/components/modals/SyncConflictModal';
import { StoreSelectorSheet } from './StoreSelectorSheet';
import { NotificationCenter } from './NotificationCenter';
import { cn } from '@/lib/utils';
import { isAdminLevel } from '@/lib/roles';
import { UserContract } from '@/contracts/user';
import { NavigationItem } from '@/hooks/ui/useTerminalNavigation';
import { ViewType, useUIStore } from '@/store';
import { useIsMobile } from '@/hooks/ui/useMobile';
import { HelpLauncher } from './views/help/HelpLauncher';
import { getBreadcrumbForView } from '@/config/navigation/navigation-map';

interface HeaderProps {
  // CP-SIDEBAR-RESTORATION-001 (2026-11-24): el Header ya NO alterna la
  // visibilidad del menú en desktop — el ÚNICO control vive en el encabezado
  // del propio menú. Aquí queda SOLO el control de navegación móvil (§7 de la
  // misión), que abre el drawer temporal; el cierre vive dentro del panel.
  onOpenMobileSidebar: () => void;
  currentView: string;
  navigationItems: NavigationItem[];
  onViewChange: (view: ViewType) => void;
  user: UserContract | null;
  handleSetActiveStore: (id: string) => void;
  allStores?: any[];
  onLogout?: () => void;
  /** ADN-ENTRADA-BLOQUEO-001 (misión §4): bloqueo manual inmediato de la sesión. */
  onLock?: () => void;
}

export const Header = ({
  onOpenMobileSidebar,
  currentView,
  navigationItems,
  onViewChange,
  user,
  handleSetActiveStore,
  allStores = [],
  onLogout,
  onLock,
}: HeaderProps) => {
  // CP-SIDEBAR-RESTORATION-001 (§7): el control de navegación existe SOLO en
  // móvil (<768px). Se condiciona por JS (useIsMobile) y no solo por CSS:
  // en desktop el botón NO existe en el DOM — la inspección (manual o
  // automatizada) encuentra un único control en toda la aplicación.
  const isMobile = useIsMobile();
  // F1-T04: estado de búsqueda para el dropdown del selector de tienda.
  // Permite filtrar tiendas por nombre cuando hay 10+ (antes era una lista plana sin filtro).
  const [storeSearch, setStoreSearch] = useState('');

  // GATE 1: título de contexto — usa el label del menú derivado y, para vistas
  // contextuales (tarjetas de hub, vistas técnicas), el último tramo del breadcrumb.
  const { ipvActiveTab, activeCostSection } = useUIStore();
  const crumbs = getBreadcrumbForView(currentView, ipvActiveTab, activeCostSection);
  const viewTitle = navigationItems.find(i => i.id === currentView)?.label
    || crumbs[crumbs.length - 1]?.label
    || 'Panel';

  // Determine which list of stores to show
  // CP-ORG-001 ciclo 4: nivel administrativo transversal (admin|superadmin)
  const storesToShow = isAdminLevel(user?.role) && allStores.length > 0
    ? allStores.map(s => ({ id: s.id, name: s.name }))
    : user?.memberships?.filter(m => m.status === 'active').map(m => ({
        id: m.store_id || '',
        name: m.store?.name || (m.store_id ? `Sucursal ${m.store_id.slice(0, 4)}` : 'Desconocida')
      })) || [];

  // F1-T04: lista filtrada por el texto de búsqueda. Si storeSearch está vacío,
  // muestra todas. Case-insensitive sobre el nombre de la tienda.
  const filteredStores = useMemo(() => {
    if (!storeSearch.trim()) return storesToShow;
    const q = storeSearch.toLowerCase().trim();
    return storesToShow.filter(s => s.name.toLowerCase().includes(q));
  }, [storesToShow, storeSearch]);

  const activeStore = storesToShow.find(s => s.id === user?.activeStoreId);
  const activeStoreName = activeStore?.name || 'Seleccionar Tienda';

  return (
    // CP-SIDEBAR-RESTORATION-001: sin elevaciones condicionales — el header
    // mantiene su z-30 clásico; el drawer móvil (z-40) lo cubre temporalmente
    // y el cierre vive dentro del propio panel.
    <header
      data-entry="header"
      className={cn(
      "adn-entry backdrop-blur-xl p-1.5 sm:px-4 sm:py-2 sticky top-0 w-full pt-[env(safe-area-inset-top)] shrink-0 border-b border-border/50",
      "z-30 bg-background/80",
    )}>
      <div className="flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-4 flex-1 overflow-hidden">
          {/* CP-SIDEBAR-RESTORATION-001 (§7): control de navegación MÓVIL —
              abre el drawer temporal. En desktop NO se renderiza: única
              inspección visual = UN SOLO control en toda la app (el toggle
              del encabezado del menú). */}
          {isMobile && (
            <button
              onClick={onOpenMobileSidebar}
              className="w-11 h-11 flex items-center justify-center shrink-0 rounded-xl border border-border/50 bg-muted/50 hover:bg-muted active:scale-90 transition-all"
              aria-label="Abrir menú lateral"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}

          <div className="flex items-center gap-2 sm:gap-4 overflow-x-auto min-w-0 flex-1 no-scrollbar pr-2">
            <h1 className="text-[clamp(0.75rem,3.5vw,1.25rem)] font-label font-bold capitalize tracking-tight text-primary whitespace-nowrap shrink-0">
              {viewTitle}
            </h1>

            <div className="h-4 w-[1px] bg-border/50 shrink-0 mx-1 hidden sm:block" />

            <div className="flex items-center gap-2 min-w-0 shrink-0">
              {storesToShow.length > 0 && (
                <>
                  {/* F5-T01: En mobile (<768px) usar bottom sheet en vez de dropdown.
                      Nombres completos visibles, mejor UX táctil. */}
                  <StoreSelectorSheet
                    stores={storesToShow}
                    activeStoreId={user?.activeStoreId}
                    activeStoreName={activeStoreName}
                    onSelect={handleSetActiveStore}
                    trigger={
                      <button
                        className={cn(
                          "group relative flex items-center justify-center gap-1.5 px-2.5 h-11 rounded-xl transition-all outline-none border shrink-0 w-11 sm:w-auto sm:px-3 sm:gap-2 sm:min-w-0 sm:max-w-none",
                          storesToShow.length > 1
                            ? "bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/20 hover:opacity-90"
                            : "bg-muted/50 border-border/50 text-primary cursor-default"
                        )}
                        disabled={storesToShow.length <= 1}
                        aria-label={`Tienda actual: ${activeStoreName}${storesToShow.length > 1 ? '. Toca para cambiar.' : ''}`}
                      >
                        <BuildingIcon aria-hidden="true" className={cn("w-4 h-4 shrink-0", storesToShow.length > 1 ? "text-primary-foreground" : "text-primary")} />
                        {/* FIX-AUDIT-MOBILE-A: En móvil (<640px) NO mostrar el nombre de la tienda
                            porque no cabe en el header. Solo icono + chevron (44px total).
                            El nombre se muestra dentro del bottom sheet al abrirlo.
                            En desktop (sm+) se muestra el nombre completo como antes.
                            Screen readers reciben el nombre via aria-label. */}
                        <span className="sr-only sm:not-sr-only sm:text-[10px] sm:font-black sm:uppercase sm:tracking-tight sm:truncate sm:text-primary-foreground">
                          {activeStoreName}
                        </span>
                        {storesToShow.length > 1 && (
                          <ChevronDown className="w-3.5 h-3.5 text-primary-foreground/70 shrink-0" />
                        )}
                      </button>
                    }
                  />
                  {/* DropdownMenu original — solo visible en desktop (sm:block) */}
                  <div className="hidden sm:block">
                  <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      className={cn(
                        "group relative flex items-center gap-2 px-3 h-11 rounded-xl transition-all outline-none border min-w-0 max-w-[130px] sm:max-w-none",
                        storesToShow.length > 1
                          ? "bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/20 hover:opacity-90"
                          : "bg-muted/50 border-border/50 text-primary cursor-default"
                      )}
                      disabled={storesToShow.length <= 1}
                    >
                      <BuildingIcon aria-hidden="true" className={cn("w-4 h-4 shrink-0", storesToShow.length > 1 ? "text-primary-foreground" : "text-primary")} />

                      <span className="text-[10px] sm:text-xs font-black uppercase truncate tracking-tight text-primary-foreground">
                        {activeStoreName}
                      </span>

                      {storesToShow.length > 1 && (
                        <ChevronDown className="w-3.5 h-3.5 text-primary-foreground/70 shrink-0" />
                      )}

                      {/* Micro-interaction highlight for trigger */}
                      {storesToShow.length > 1 && (
                        <div className="absolute inset-0 rounded-xl bg-primary-foreground/5 opacity-0 group-hover:opacity-100 transition-opacity" />
                      )}
                    </button>
                  </DropdownMenuTrigger>

                  {storesToShow.length > 1 && (
                    <DropdownMenuContent
                      align="start"
                      className="w-[calc(100vw-32px)] sm:w-64 p-2 rounded-2xl bg-card border-border shadow-2xl z-40"
                      // F1-T04: limpiar la búsqueda al cerrar el dropdown para que la próxima
                      // apertura empiece con la lista completa.
                      onCloseAutoFocus={() => setStoreSearch('')}
                    >
                      <div className="px-2 py-1.5 text-[10px] font-black uppercase tracking-widest text-muted-foreground mb-1">
                        Cambiar Sucursal
                      </div>
                      {/* F1-T04: input de búsqueda para filtrar tiendas por nombre.
                          Esencial cuando el usuario tiene 10+ tiendas — antes era una lista
                          plana sin filtro que obligaba a escrollear.
                          onKeyDown stopPropagation evita que las flechas del DropdownMenu
                          interfieran con el typing. */}
                      <div className="relative mb-2">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" aria-hidden="true" />
                        <input
                          type="text"
                          value={storeSearch}
                          onChange={(e) => setStoreSearch(e.target.value)}
                          onKeyDown={(e) => e.stopPropagation()}
                          placeholder="Buscar sucursal..."
                          aria-label="Buscar sucursal por nombre"
                          className="w-full pl-8 pr-3 py-2 h-9 rounded-lg bg-muted/40 border border-border/50 text-xs font-medium outline-none focus:ring-1 focus:ring-primary focus:border-primary/30 transition-all"
                          autoComplete="off"
                        />
                      </div>
                      <div className="max-h-[260px] overflow-y-auto no-scrollbar">
                        {filteredStores.length > 0 ? (
                          filteredStores.map((s) => (
                            <DropdownMenuItem
                              key={s.id}
                              onClick={() => { handleSetActiveStore(s.id); setStoreSearch(''); }}
                              className={cn(
                                "flex items-center justify-between px-3 py-4 rounded-xl cursor-pointer transition-colors focus:bg-primary/10 focus:text-primary min-h-[44px]",
                                user?.activeStoreId === s.id ? "bg-primary/10 text-primary font-bold" : "text-muted-foreground hover:bg-muted"
                              )}
                            >
                              <div className="flex items-center gap-3 truncate">
                                <BuildingIcon aria-hidden="true" className={cn("w-4 h-4 shrink-0", user?.activeStoreId === s.id ? "text-primary" : "text-muted-foreground/40")} />
                                <span className="text-xs font-black uppercase tracking-tight truncate">{s.name}</span>
                              </div>
                              {user?.activeStoreId === s.id && (
                                <Check aria-hidden="true" className="w-4 h-4 text-primary shrink-0" />
                              )}
                            </DropdownMenuItem>
                          ))
                        ) : (
                          // F1-T04: estado vacío cuando la búsqueda no coincide con ninguna tienda
                          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                            No se encontraron sucursales con "<strong>{storeSearch}</strong>"
                          </div>
                        )}
                      </div>
                    </DropdownMenuContent>
                  )}
                </DropdownMenu>
                </div>
                </>
              )}

              <p className="text-xs font-semibold text-muted-foreground truncate hidden lg:block ml-2">
                {user?.fullName}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          {/* F6-T02: Centro de notificaciones por tienda (bell icon con badge) */}
          <NotificationCenter />
          <ThemeToggle />
          <SyncConflictModal />

          {/* FIX-AUDIT-MOBILE: Avatar dropdown oculto en móvil (<640px).
              Las opciones (Mi Perfil, Configuración, Salir) se movieron al sidebar
              inferior para liberar el header móvil de un icono.
              En desktop (sm+) se mantiene el dropdown completo. */}
          <div className="hidden sm:block">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                className="w-11 h-11 flex items-center justify-center rounded-full bg-primary text-primary-foreground text-xs sm:text-sm font-bold uppercase tracking-tight hover:ring-2 hover:ring-primary/30 hover:ring-offset-2 hover:ring-offset-background active:scale-90 transition-all shrink-0"
                aria-label="Menú de usuario"
              >
                {user?.fullName ? user.fullName.split(' ').map(n => n[0]).slice(0, 2).join('') : '?'}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64 sm:w-72 p-2 rounded-2xl bg-card border-border shadow-2xl z-50">
              <DropdownMenuLabel className="p-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-sm font-bold uppercase shrink-0">
                    {user?.fullName ? user.fullName.split(' ').map(n => n[0]).slice(0, 2).join('') : '?'}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold truncate">{user?.fullName || 'Usuario'}</p>
                    <p className="text-xs text-muted-foreground truncate">{user?.email || 'sin correo'}</p>
                  </div>
                </div>
                {user?.role && (
                  <span className="mt-2 inline-block px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-black uppercase tracking-widest">
                    {user.role}
                  </span>
                )}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer focus:bg-primary/10 focus:text-primary min-h-[44px]"
                onClick={() => onViewChange('settings')}
              >
                <User aria-hidden="true" className="w-4 h-4 text-muted-foreground" />
                <span className="text-xs font-semibold">Mi Perfil</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer focus:bg-primary/10 focus:text-primary min-h-[44px]"
                onClick={() => onViewChange('settings')}
              >
                <Settings aria-hidden="true" className="w-4 h-4 text-muted-foreground" />
                {/* F4 (IA-F03): "Ajustes" — mismo label que el menú lateral para la misma
                    vista; "Configuración" era la 4ª identidad de settings. */}
                <span className="text-xs font-semibold">Ajustes</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {/* ADN-ENTRADA-BLOQUEO-001 (misión §4): «Bloquear» junto a «Cerrar Sesión».
                  Funciones claramente diferenciadas: Bloquear PROTEGE la sesión actual
                  sin cerrarla (pantalla de bloqueo con desbloqueo por contraseña);
                  Cerrar Sesión TERMINA la sesión del usuario. */}
              <DropdownMenuItem
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer focus:bg-primary/10 focus:text-primary min-h-[44px]"
                onClick={() => onLock?.()}
                data-testid="header-lock-action"
              >
                <LockKeyhole aria-hidden="true" className="w-4 h-4 text-muted-foreground" />
                <span className="text-xs font-semibold">Bloquear</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer focus:bg-danger/10 focus:text-danger min-h-[44px] text-danger"
                onClick={() => onLogout?.()}
              >
                <LogOut aria-hidden="true" className="w-4 h-4" />
                <span className="text-xs font-semibold">Cerrar Sesión</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </div>

          <HelpLauncher
            view={currentView}
            variant={currentView === 'help' ? 'solid' : 'outline'}
            className={currentView === 'help' ? '' : 'bg-muted/50 hover:bg-muted border-border/50'}
          />

        </div>
      </div>

      {/* Subtle green gradient accent line with glow shadow above */}
      {/* FIX-PERF-BG (2026-07-13): oculto en modo performance via clase CSS */}
      <div className="absolute bottom-0 left-0 right-0 perf-hide-gradient">
        <div className="h-4 bg-gradient-to-b from-transparent to-[#22c55e]/[0.03]" />
        <div className="h-px bg-gradient-to-r from-transparent via-[#22c55e]/40 to-transparent" />
      </div>
    </header>
  );
};
export default Header;
