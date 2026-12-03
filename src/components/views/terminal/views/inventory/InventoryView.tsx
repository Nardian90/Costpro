'use client';

/**
 * InventoryView — Vista de Inventario (patrón TABS).
 *
 * ════════════════════════════════════════════════════════════════════════
 * M-1 (IA Audit): Patrón unificado de navegación para vistas complejas.
 * ════════════════════════════════════════════════════════════════════════
 * Esta vista usa el patrón TABS: tabs internas (Stock | Catálogo | Trazabilidad)
 * que cambian el contenido en sitio sin cambiar la vista activa del sidebar.
 *
 * Aplicable cuando hay 2-4 secciones homogéneas (vista de la misma entidad).
 * Ver SalesHubView para el patrón HUB complementario.
 *
 * PROHIBIDO: mezclar ambos patrones en la misma vista. Ver SalesHubView para
 * la especificación completa del patrón unificado.
 * ════════════════════════════════════════════════════════════════════════
 */

import { useState, useEffect, useMemo, useTransition, useCallback, useRef } from 'react';
import type { ProductFCStatus } from '@/types';
import { useAuthStore } from '@/store';
import { useInventory, useAdjustStock } from '@/hooks/api/useInventory';
import { Download, Plus, X, LayoutList, Table as TableIcon, Package, BarChart3, FileSpreadsheet, Filter, Eye, EyeOff, Store, CheckCircle2, Calculator, DollarSign, Tag, Pencil, Settings2, SlidersHorizontal, HeartPulse, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-002: los toggles de visibilidad migran a la
// puerta de datos del dominio (/api/inventory/stock/products/visibility*).
// La vista YA NO importa supabaseClient ni el cliente admin: la autorización
// por tienda, el update con filtro de origen y la auditoría corren server-side.
import { apiFetch } from '@/lib/api-fetch';

import InventoryCardView from './InventoryCardView';
import InventoryTableView from './InventoryTableView';
import InventoryMobileTable from './InventoryMobileTable';
import ProductReceptionView from './ProductReceptionView';
import InventoryAdjustmentModal from './InventoryAdjustmentModal';
import KardexModal from './KardexModal';
import ABCAnalysisModal from './ABCAnalysisModal';
import { ProductCostAnalysisModal } from './ProductCostAnalysisModal';
import { Product } from '@/types';
import { uuidRegex } from '@/validation/schemas';
import ActionMenu, { Action } from '@/components/ui/ActionMenu';
import SearchBar from '@/components/ui/SearchBar';
import { BaseModal } from '@/components/ui/BaseModal';
import { CategoryChips, ViewSwitcher } from '@/components/ui/atomic';
import { StateRenderer } from '@/components/ui/StateRenderer';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/ui/useMobile';
import { cn } from '@/lib/utils';
import { QueryInspector } from '@/components/ui/QueryInspector';
import { useStockAlerts } from '@/hooks/logic/useStockAlerts';
import StockAlertsPanel from './StockAlertsPanel';
import InventoryKPIs from './InventoryKPIs';
import { AlertTriangle, ArrowUp } from 'lucide-react';
import { useProductFCStatus, type FCCoverageData } from '@/hooks/ui/useProductFCStatus';
import { FCStatusBadge, FCCoverageBar } from '@/components/ui/FCStatusBadge';
import { FCQuickIcon } from '@/components/ui/FCQuickIcon';
import { FCPreviewModal } from '@/components/ui/FCPreviewModal';
import { ProductFCSync } from '@/components/ui/ProductFCSync';
import { getQuickPdfUrl } from '@/lib/integration/fc-automation';
import type { FCResolutionResult } from '@/lib/integration/fc-automation';
// MISIÓN 2026-11-06 (Objetivo 3): exportación COMPLETA del Stock actual (PDF+Excel)
import { fetchAllStockFromSupabase, matchesStockFilter, resolveExportFCStatuses, describeStockFilters, type StockExportProduct, type StockFilterValue } from '@/lib/inventory/stock-export';
// CP-INVENTORY-UNIT-VALUE-TO-STOCK-AMOUNT-001: modo de visualización unitario/importe
import { INVENTORY_DISPLAY_MODE_STORAGE_KEY, resolveInventoryDisplayMode, type InventoryDisplayMode } from '@/lib/inventory/display-mode';
import { buildStockActualPdf, stockFileName } from '@/components/views/terminal/views/inventory/inventory-stock-pdf';
// Tabs: Catálogo y Trazabilidad (import dinámico para code-splitting)
import dynamic from 'next/dynamic';
const CatalogView = dynamic(() => import('@/components/views/terminal/views/catalog/CatalogView'), { ssr: false });
const StockHistoryView = dynamic(() => import('@/components/views/terminal/views/stock_history/StockHistoryView'), { ssr: false });

// Reused from CatalogView — full product editor (modal) shared between Catalog and Stock Actual tabs.
import EditProductModal, { type EditFormState, type EditVariant } from '@/components/views/terminal/views/catalog/EditProductModal';
import { useUpdateProduct } from '@/hooks/api/useProducts';
import { compressImage } from '@/lib/image-compress';
import { getSupabaseUrl } from '@/lib/utils';
import { catalogService } from '@/services/catalog-service';

const PAGE_LIMIT = 20;

const EmptyInventoryComponent = ({ filtered, onClearFilters }: { filtered?: boolean; onClearFilters?: () => void }) => (
    <div className="col-span-full py-32 text-center border-2 border-dashed border-border rounded-xl bg-card/50">
        <Package className="w-16 h-16 mx-auto mb-6 opacity-5" aria-hidden="true" />
        {/* F3-B3: distinguir inventario vacío real de búsqueda/filtros sin resultados */}
        <p className="text-xl font-black text-muted-foreground uppercase tracking-widest">
            {filtered ? 'Sin resultados' : 'Inventario Vacío'}
        </p>
        <p className="text-sm text-muted-foreground mt-2">
            {filtered
                ? 'No se encontraron productos con los filtros seleccionados. Intenta ajustar los criterios.'
                : 'No hay productos registrados todavía. Añade productos para empezar a controlar tu stock.'}
        </p>
        {filtered && onClearFilters && (
            <button
                type="button"
                onClick={onClearFilters}
                className="mt-6 px-4 py-2 text-xs font-bold uppercase border border-border rounded-lg hover:bg-muted transition-all"
            >
                Limpiar filtros
            </button>
        )}
    </div>
);

const InventoryLoadingSkeleton = ({ layoutMode }: { layoutMode: 'table' | 'card' }) => (
    <div className={cn(
        layoutMode === 'card' ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6" : "space-y-4"
    )}>
        {[...Array(6)].map((_, i) => (
            <Skeleton key={i} className={cn(
                "w-full rounded-2xl",
                layoutMode === 'card' ? "h-64" : "h-16"
            )} />
        ))}
    </div>
);

export default function InventoryView() {
    const { user } = useAuthStore();
    const isMobile = useIsMobile();
    const [isPending, startTransition] = useTransition();
    const queryClient = useQueryClient();

    const [currentView, setCurrentView] = useState<'inventory' | 'reception'>('inventory');
    // ── Persistencia de UI (Cambio 1) ──────────────────────────────
    // Tab activo, layout, categoría seleccionada y filtros se persisten en
    // localStorage para sobrevivir navegación entre vistas. Las claves usan
    // el namespace `costpro:inventory:*` para evitar colisiones.
    const [inventoryTab, setInventoryTab] = useState<'stock' | 'catalog' | 'trazabilidad'>(() => {
      if (typeof window !== 'undefined') {
        const v = localStorage.getItem('costpro:inventory:tab');
        if (v === 'stock' || v === 'catalog' || v === 'trazabilidad') return v;
      }
      return 'stock';
    });
    const [layoutMode, setLayoutMode] = useState<'table' | 'card'>(() => {
      if (typeof window !== 'undefined') {
        const v = localStorage.getItem('costpro:inventory:layout');
        if (v === 'table' || v === 'card') return v;
        // FIX (2026-07-22): default 'card' en móvil, 'table' en desktop — como CatalogView.
        // Antes siempre era 'table' y luego se forzaba 'card' en móvil sin dar opción al usuario.
        return window.innerWidth >= 768 ? 'table' : 'card';
      }
      return 'table';
    });
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);

    // Debounce search to avoid excessive API calls
    useEffect(() => {
        if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
        searchTimeoutRef.current = setTimeout(() => {
            setDebouncedSearch(searchTerm);
        }, 300);
        return () => { if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current); };
    }, [searchTerm]);
    const [selectedCategory, setSelectedCategory] = useState(() => {
      if (typeof window !== 'undefined') {
        return localStorage.getItem('costpro:inventory:category') || '';
      }
      return '';
    });
    const [stockFilter, setStockFilter] = useState<'with_stock' | 'all' | 'normal' | 'low' | 'out'>(() => {
      if (typeof window !== 'undefined') {
        const v = localStorage.getItem('costpro:inventory:stockFilter');
        if (v === 'with_stock' || v === 'all' || v === 'normal' || v === 'low' || v === 'out') return v;
      }
      return 'with_stock';
    });
    const [fcFilter, setFcFilter] = useState<'all' | 'vigente' | 'pendiente' | 'sin_fc'>(() => {
      if (typeof window !== 'undefined') {
        const v = localStorage.getItem('costpro:inventory:fcFilter');
        if (v === 'all' || v === 'vigente' || v === 'pendiente' || v === 'sin_fc') return v;
      }
      return 'all';
    });
    // CP-INVENTORY-UNIT-VALUE-TO-STOCK-AMOUNT-001: modo de visualización monetaria.
    // «unitario» = comportamiento actual (default); «importe» = existencia × valor
    // unitario por fila. Es SOLO presentación: no altera datos, costos ni valoración,
    // y se persiste con el mismo patrón localStorage que el resto de la vista.
    const [displayMode, setDisplayMode] = useState<InventoryDisplayMode>(() => {
      if (typeof window !== 'undefined') {
        return resolveInventoryDisplayMode(localStorage.getItem(INVENTORY_DISPLAY_MODE_STORAGE_KEY));
      }
      return 'unitario';
    });
    const [selectedFCProduct, setSelectedFCProduct] = useState<Product | null>(null);
    const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);
    const [kardexProduct, setKardexProduct] = useState<Product | null>(null);
    const [showABC, setShowABC] = useState(false);
    const [costAnalysisProduct, setCostAnalysisProduct] = useState<Product | null>(null);
    const [preselectedProduct, setPreselectedProduct] = useState<Product | null>(null);
    const [isAlertsPanelOpen, setIsAlertsPanelOpen] = useState(false);
    const [showScrollTop, setShowScrollTop] = useState(false);
    const [togglingVisibleId, setTogglingVisibleId] = useState<string | null>(null);
    const [togglingPriceVisibleId, setTogglingPriceVisibleId] = useState<string | null>(null);
    const [togglingStockVisibleId, setTogglingStockVisibleId] = useState<string | null>(null);
    const [togglingPromotionId, setTogglingPromotionId] = useState<string | null>(null);
    const [bulkToggling, setBulkToggling] = useState(false);
    // Local visibility overrides: survives React Query refetches that don't include visible_en_tienda
    const [visibilityOverrides, setVisibilityOverrides] = useState<Record<string, boolean>>({});

    // --- Product Edit Modal (reused from CatalogView) ---
    // Mirrors the same edit lifecycle used by CatalogView so the user gets the
    // SAME editor experience from the Stock Actual tab. State is local-only and
    // kept in sync with the product being edited via handleOpenEdit/handleCloseEdit.
    const [editingProduct, setEditingProduct] = useState<Product | null>(null);
    const [editForm, setEditForm] = useState<EditFormState>({
        name: '', sku: '', category: '',
        // MISIÓN TIPO-DE-ARTÍCULO: default = producto físico.
        is_service: false,
        // CP-OPERATIONAL-CLASS-001: sin clasificación hasta que el usuario elija.
        operational_class: null,
        price: 0, precio_empresa: 0,
        precio_empresa_currency: 'CUP', cost_price: 0, unit_of_measure: 'unidad',
        description: '', price_currency: 'CUP', barcode: '', barcode_type: 'EAN13',
        visible_en_tienda: false, price_visible: true, stock_visible: true, on_promotion: false,
    });
    const [editImage, setEditImage] = useState<File | null>(null);
    const [editImagePreview, setEditImagePreview] = useState<string | null>(null);
    const [isUploadingEditImage, setIsUploadingEditImage] = useState(false);
    const [editVariants, setEditVariants] = useState<EditVariant[]>([]);
    const [showEditVariants, setShowEditVariants] = useState(false);
    const updateProductMutation = useUpdateProduct();

    // --- Search Config Modal ---
    // Refactor: las categorías, filtros de stock y acciones masivas ahora viven
    // en un modal dedicado en vez de un panel colapsable dentro del SearchBar.
    // El botón de ajustes muestra un badge con la cantidad de filtros activos.
    const [showSearchConfig, setShowSearchConfig] = useState(false);
    const [showSaludInventario, setShowSaludInventario] = useState(false);
    const [showFCModal, setShowFCModal] = useState(false);

    const { mutateAsync: adjustStock } = useAdjustStock();

    // Persistencia (Cambio 1): sincroniza los 5 estados con localStorage.
    useEffect(() => {
      if (typeof window !== 'undefined') localStorage.setItem('costpro:inventory:tab', inventoryTab);
    }, [inventoryTab]);
    useEffect(() => {
      if (typeof window !== 'undefined') localStorage.setItem('costpro:inventory:layout', layoutMode);
    }, [layoutMode]);
    useEffect(() => {
      if (typeof window !== 'undefined') localStorage.setItem('costpro:inventory:category', selectedCategory);
    }, [selectedCategory]);
    useEffect(() => {
      if (typeof window !== 'undefined') localStorage.setItem('costpro:inventory:stockFilter', stockFilter);
    }, [stockFilter]);
    useEffect(() => {
      if (typeof window !== 'undefined') localStorage.setItem('costpro:inventory:fcFilter', fcFilter);
    }, [fcFilter]);
    // Persistencia del selector de visualización (mismo patrón que tab/layout/filtros)
    useEffect(() => {
      if (typeof window !== 'undefined') localStorage.setItem(INVENTORY_DISPLAY_MODE_STORAGE_KEY, displayMode);
    }, [displayMode]);

    // FIX (2026-07-22): Ya NO forzamos 'card' al detectar móvil.
    // El usuario puede elegir entre card/table vía ViewSwitcher en cualquier viewport.
    // El default (línea 109) ya es 'card' en móvil, 'table' en desktop.
    // Si el usuario cambia explícitamente, se respeta y se persiste en localStorage.
    const prevIsMobileRef = useRef(isMobile);
    useEffect(() => {
        // Solo limpiamos el ref para tracking futuro, sin forzar layout.
        prevIsMobileRef.current = isMobile;
    }, [isMobile]);

    const {
        data,
        error,
        fetchNextPage,
        hasNextPage,
        isFetchingNextPage,
        isLoading,
        refetch: refetchInventoryQuery,
    } = useInventory(user?.activeStoreId, debouncedSearch, selectedCategory, PAGE_LIMIT);

    const products = useMemo(() => {
        const rawProducts = data?.pages.flatMap(page => page.products) || [];
        return rawProducts
            .filter(p =>
                p.id &&
                uuidRegex.test(p.id) &&
                (!p.store_id || uuidRegex.test(p.store_id))
            )
            .map(p => ({
                ...p,
                // Merge local override so toggles survive RPC refetches
                visible_en_tienda: p.id in visibilityOverrides
                    ? visibilityOverrides[p.id]
                    : p.visible_en_tienda,
            }));
    }, [data, visibilityOverrides]);

    // ── FC Integration ──────────────────────────────────────────────
    const {
        fcInfoMap,
        coverage: fcCoverage,
        getFCStatus,
        isLoading: isLoadingFC,
        hasStoreTemplate,
    } = useProductFCStatus(products);

    // FC status map for passing to child views
    const fcStatusMap = useMemo(() => {
        const map = new Map<string, ProductFCStatus>();
        for (const product of products) {
            map.set(product.id, getFCStatus(product.id));
        }
        return map;
    }, [products, getFCStatus]);

    // FC resolution map for passing to child views
    const fcResolutionMap = useMemo(() => {
        const map = new Map<string, FCResolutionResult>();
        for (const product of products) {
            const info = fcInfoMap.get(product.id);
            if (info) map.set(product.id, info.resolution);
        }
        return map;
    }, [products, fcInfoMap]);

    // FC counts for filter chips
    const fcVigenteCount = useMemo(() => fcCoverage.vigente, [fcCoverage]);
    const fcPendienteCount = useMemo(() => fcCoverage.pendiente, [fcCoverage]);
    const fcSinFCCount = useMemo(() => fcCoverage.sin_fc, [fcCoverage]);

    // ── View FC Handler ──────────────────────────────────────────────
    const handleViewFC = useCallback((product: Product, resolution: FCResolutionResult) => {
        setSelectedFCProduct(product);
    }, []);

    const filteredProducts = useMemo(() => {
        let filtered = products;
        // Stock filter — default 'with_stock' (oculta sin stock para no hacer ruido visual)
        if (stockFilter !== 'all') {
            // MISIÓN 2026-11-06: predicado compartido con la exportación completa
            // (matchesStockFilter) → pantalla y exportaciones aplican EXACTAMENTE
            // el mismo criterio.
            filtered = filtered.filter(p => matchesStockFilter(p, stockFilter as StockFilterValue));
        }
        // FC status filter
        if (fcFilter !== 'all') {
            filtered = filtered.filter(p => getFCStatus(p.id) === fcFilter);
        }
        return filtered;
    }, [products, stockFilter, fcFilter, getFCStatus]);

    // Cuenta de filtros activos para mostrar como badge en el botón "Filtros".
    // Cualquier desviación del default cuenta como 1 filtro activo.
    const activeFilterCount = useMemo(() => {
        let count = 0;
        if (selectedCategory) count++;
        if (stockFilter !== 'with_stock') count++;
        if (fcFilter !== 'all') count++;
        return count;
    }, [selectedCategory, stockFilter, fcFilter]);

    // F3-B3: hay búsqueda/filtros activos → vacío = "sin resultados" (la búsqueda es server-side,
    // así que el total ya viene filtrado). Sin filtros y vacío = inventario realmente vacío.
    const hasActiveInventoryFilters = !!(debouncedSearch || selectedCategory || fcFilter !== 'all' || stockFilter !== 'with_stock');
    const handleClearInventoryFilters = useCallback(() => {
        setSearchTerm('');
        setDebouncedSearch('');
        setSelectedCategory('');
        setStockFilter('with_stock');
        setFcFilter('all');
    }, []);

    const stockAlerts = useStockAlerts(products);

    // Track scroll position on the terminal-content container (the actual scrollable parent)
    useEffect(() => {
        const scrollContainer = document.querySelector('.terminal-content') as HTMLElement | null;
        if (!scrollContainer) return;
        const handleScroll = () => {
            setShowScrollTop(scrollContainer.scrollTop > 400);
        };
        scrollContainer.addEventListener('scroll', handleScroll, { passive: true });
        return () => scrollContainer.removeEventListener('scroll', handleScroll);
    }, []);

    const handleScrollTop = useCallback(() => {
        const scrollContainer = document.querySelector('.terminal-content') as HTMLElement | null;
        if (scrollContainer) {
            scrollContainer.scrollTo({ top: 0, behavior: 'smooth' });
        }
    }, []);

    const uniqueCategories = useMemo(() => {
        const categorySet = new Set(products.map(p => p.category).filter(Boolean));
        return Array.from(categorySet);
    }, [products]);

    const handleCategoryChange = (value: string) => {
        startTransition(() => {
            setSelectedCategory(value);
            if (value) toast.info(`Filtrando por: ${value}`);
        });
    };

    const fetchMoreProducts = () => {
        if (hasNextPage && !isFetchingNextPage) {
            fetchNextPage();
        }
    };

    // FIX: Auto-load next pages when filteredProducts is empty but hasNextPage is true.
    // This handles the case where the first N pages have stock=0 products and the
    // 'with_stock' filter hides them all. Without this, the user sees "Inventario Vacío"
    // even though products with stock exist in later pages.
    const autoLoadRef = useRef(false);
    useEffect(() => {
        if (
            inventoryTab === 'stock' &&
            filteredProducts.length === 0 &&
            hasNextPage &&
            !isFetchingNextPage &&
            !isLoading &&
            !autoLoadRef.current
        ) {
            autoLoadRef.current = true;
            fetchNextPage();
        }
        // Reset the guard when products appear or when we run out of pages
        if (filteredProducts.length > 0 || !hasNextPage) {
            autoLoadRef.current = false;
        }
    }, [filteredProducts.length, hasNextPage, isFetchingNextPage, isLoading, inventoryTab, fetchNextPage]);

    // ── MISIÓN 2026-11-06 (Objetivo 3B/3C): exportación COMPLETA del stock ──
    // ANTES: el Excel tomaba `products` (páginas acumuladas por scroll infinito,
    // 20/página) e ignoraba los filtros client-side → archivo silenciosamente
    // incompleto que dependía de cuánto se había scrolleado.
    // AHORA: se descarga el conjunto COMPLETO desde la MISMA fuente canónica
    // (RPC get_paginated_products, con búsqueda/categoría server-side iguales
    // a la pantalla) y se aplican los MISMOS predicados client-side (estado de
    // stock y FC) → el archivo contiene todo lo que cumple los criterios
    // aplicados, sin necesidad de recorrer la tabla. El fetchAllStockFromSupabase
    // falla explícitamente si no puede cubrir el total (nunca exportación parcial
    // silenciosa). El PDF comparte ESTE mismo dataset → pantalla, PDF y Excel
    // coherentes.
    const buildFullStockExportData = useCallback(async (): Promise<{ products: StockExportProduct[]; storeName: string; filtersLabel: string }> => {
        if (!user?.activeStoreId || !uuidRegex.test(user.activeStoreId)) {
            throw new Error('No hay una tienda activa válida para exportar.');
        }
        // 1) Conjunto COMPLETO desde la fuente (búsqueda + categoría server-side,
        //    idénticas a las de la tabla en pantalla).
        const allProducts = await fetchAllStockFromSupabase(user.activeStoreId, debouncedSearch, selectedCategory);
        if (allProducts.length === 0) {
            throw new Error('No hay productos para exportar con los criterios aplicados.');
        }
        // 2) Mismos predicados client-side de la vista.
        let rows = allProducts.filter(p => matchesStockFilter(p, stockFilter as StockFilterValue));
        if (fcFilter !== 'all') {
            // FC para TODOS los productos exportados (incluidos los no cargados
            // en pantalla): se resuelven con el mismo motor que la vista.
            const fcMap = await resolveExportFCStatuses(allProducts, user.activeStoreId);
            rows = rows.filter(p => fcMap.get(p.id) === fcFilter);
        }
        if (rows.length === 0) {
            throw new Error('Ningún producto cumple los filtros aplicados.');
        }
        // Nombre de la tienda activa (membresías del usuario; fallback = id)
        const storeName = user.memberships?.find(m => m.store_id === user.activeStoreId)?.store?.name
            || user.activeStoreId;
        const filtersLabel = describeStockFilters(debouncedSearch, selectedCategory, stockFilter as StockFilterValue, fcFilter);
        return { products: rows, storeName, filtersLabel };
    }, [user?.activeStoreId, user?.memberships, debouncedSearch, selectedCategory, stockFilter, fcFilter]);

    const handleExportExcel = useCallback(async () => {
        const toastId = toast.loading('Descargando inventario completo...');
        try {
            const { products: rows, storeName } = await buildFullStockExportData();
            const XLSX = await import('@e965/xlsx');
            const data = rows.map(p => ({
                'SKU': p.sku || '',
                'Nombre': p.name || '',
                'Stock Actual': p.stock_current || 0,
                'Precio': Number((p.price || 0).toFixed(2)),
                'Costo Promedio': Number((p.cost_average || 0).toFixed(2)),
                'Valor Total': Number(((p.stock_current || 0) * (p.cost_average || 0)).toFixed(2)),
                'Categoría': p.category || '',
            }));
            const worksheet = XLSX.utils.json_to_sheet(data);
            worksheet['!cols'] = [{ wch: 15 }, { wch: 35 }, { wch: 14 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 20 }];
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'Inventario');
            XLSX.writeFile(workbook, stockFileName(storeName, 'xlsx'));
            toast.success(`Inventario completo exportado: ${rows.length} productos`, { id: toastId });
        } catch (error) {
            console.error('Error al exportar Excel:', error);
            toast.error(error instanceof Error ? error.message : 'Error al exportar a Excel', { id: toastId });
        }
    }, [buildFullStockExportData]);

    const handleExportPdf = useCallback(async () => {
        const toastId = toast.loading('Generando PDF del inventario completo...');
        try {
            const { products: rows, storeName, filtersLabel } = await buildFullStockExportData();
            const doc = await buildStockActualPdf({
                storeName,
                generatedAt: new Date().toISOString(),
                filtersLabel,
                products: rows,
            });
            doc.save(stockFileName(storeName, 'pdf'));
            toast.success(`PDF generado: ${rows.length} productos`, { id: toastId });
        } catch (error) {
            console.error('Error al exportar PDF:', error);
            toast.error(error instanceof Error ? error.message : 'Error al generar el PDF', { id: toastId });
        }
    }, [buildFullStockExportData]);

    const actions: Action[] = [
        // FIX (2026-07-22): duplicate `toggle-layout` action removed — the ViewSwitcher
        // below the search bar already exposes the same toggle (table ↔ card), so
        // having a second button in ActionMenu was redundant and caused confusion.
        {
            id: 'toggle-reception',
            label: currentView === 'inventory' ? 'Nueva Recepción' : 'Volver a Inventario',
            icon: currentView === 'inventory' ? Plus : X,
            onClick: () => setCurrentView(prev => prev === 'inventory' ? 'reception' : 'inventory'),
            variant: currentView === 'inventory' ? 'primary' : 'danger',
            ariaLabel: currentView === 'inventory' ? "Ir a registrar nueva recepción de mercancía" : "Volver al listado de inventario"
        },
        {
            id: 'export-excel',
            label: 'Exportar Excel (completo)',
            icon: FileSpreadsheet,
            onClick: handleExportExcel,
            variant: 'outline',
            className: currentView === 'inventory' ? 'flex' : 'hidden',
        },
        {
            id: 'export-pdf',
            label: 'Exportar PDF (completo)',
            icon: FileText,
            onClick: handleExportPdf,
            variant: 'outline',
            className: currentView === 'inventory' ? 'flex' : 'hidden',
        },
        {
            id: 'abc-analysis',
            label: 'Análisis ABC',
            icon: BarChart3,
            onClick: () => setShowABC(true),
            variant: 'outline',
            className: currentView === 'inventory' ? 'flex' : 'hidden',
        },
        {
            id: 'cost-analysis',
            label: 'Análisis de Costos',
            icon: Calculator,
            onClick: () => {
                // GAP-4: toast en lugar de alert
                if (products.length === 0) {
                    toast.error('No hay productos para analizar');
                    return;
                }
                // GAP-3: Si solo hay 1 producto, abrir directamente; si hay varios, abrir el primero
                // (el usuario puede cambiar de producto desde el selector dentro del modal)
                setCostAnalysisProduct(products[0]);
            },
            variant: 'outline',
            className: currentView === 'inventory' ? 'flex' : 'hidden',
        },
        ...(stockAlerts.length > 0 ? [{
            id: 'stock-alerts',
            label: `${stockAlerts.length} Alerta${stockAlerts.length !== 1 ? 's' : ''}`,
            icon: AlertTriangle,
            onClick: () => setIsAlertsPanelOpen(true),
            variant: 'warning' as const,
            className: currentView === 'inventory' ? 'flex' : 'hidden',
        }] : []),
    ];

    const handleAdjustProduct = useCallback((product: Product) => {
        setAdjustingProduct(product);
    }, []);

    const handleToggleVisible = useCallback(async (product: Product, visible: boolean) => {
        // Optimistic: flip immediately via local state
        setVisibilityOverrides(prev => ({ ...prev, [product.id]: visible }));
        setTogglingVisibleId(product.id);
        try {
            // PUERTA DE INVENTARIO (PILOT-002): el update directo de products y la
            // auditoría con cliente admin desde el navegador migran a la ruta
            // server-side. Misma semántica: update de la fila local por tienda con
            // RLS del usuario; la auditoría (product_visibility_on/off) ahora la
            // escribe el servidor con el actor de la sesión — antes el cliente
            // admin era siempre null en el navegador y la auditoría se saltaba.
            await apiFetch('/api/inventory/stock/products/visibility', {
                method: 'PATCH',
                body: JSON.stringify({
                    productId: product.id,
                    storeId: product.store_id ?? user?.activeStoreId,
                    flags: { visible_en_tienda: visible },
                }),
            });

            // FIX: invalidar queries para mantener coherencia al navegar
            queryClient.invalidateQueries({ queryKey: ['products'] });
            queryClient.invalidateQueries({ queryKey: ['inventory'] });

            toast.success(visible
                ? `${product.name} ahora es visible en la tienda pública`
                : `${product.name} ya no se muestra en la tienda pública`
            );
        } catch (err: unknown) {
            // Revert on error
            setVisibilityOverrides(prev => {
                const next = { ...prev };
                delete next[product.id];
                return next;
            });
            toast.error('Error al actualizar visibilidad: ' + (err instanceof Error ? err.message : String(err)));
        } finally {
            setTogglingVisibleId(null);
        }
    }, [queryClient, user?.activeStoreId]);

    // ── Cambio 2: Toggles de price_visible, stock_visible y on_promotion ──
    // Mismo patrón visual/UX que handleToggleVisible (loading state por fila,
    // toast de feedback, invalidate queries) pero sin optimistic overrides ni
    // auditoría fire-and-forget — son toggles operacionales más livianos.
    const handleTogglePriceVisible = useCallback(async (product: Product) => {
        const next = !product.price_visible;
        setTogglingPriceVisibleId(product.id);
        try {
            // PUERTA DE INVENTARIO (PILOT-002): update con filtro id+tienda y
            // autorización server-side (mismo flag, misma semántica local).
            await apiFetch('/api/inventory/stock/products/visibility', {
                method: 'PATCH',
                body: JSON.stringify({
                    productId: product.id,
                    storeId: product.store_id ?? user?.activeStoreId,
                    flags: { price_visible: next },
                }),
            });
            queryClient.invalidateQueries({ queryKey: ['products'] });
            queryClient.invalidateQueries({ queryKey: ['inventory'] });
            toast.success(next
                ? `Precio de "${product.name}" visible en la tienda`
                : `Precio de "${product.name}" oculto en la tienda`
            );
        } catch (e) {
            toast.error('Error al cambiar visibilidad del precio');
        } finally {
            setTogglingPriceVisibleId(null);
        }
    }, [queryClient, user?.activeStoreId]);

    const handleToggleStockVisible = useCallback(async (product: Product) => {
        const next = !product.stock_visible;
        setTogglingStockVisibleId(product.id);
        try {
            // PUERTA DE INVENTARIO (PILOT-002): update con filtro id+tienda y
            // autorización server-side (mismo flag, misma semántica local).
            await apiFetch('/api/inventory/stock/products/visibility', {
                method: 'PATCH',
                body: JSON.stringify({
                    productId: product.id,
                    storeId: product.store_id ?? user?.activeStoreId,
                    flags: { stock_visible: next },
                }),
            });
            queryClient.invalidateQueries({ queryKey: ['products'] });
            queryClient.invalidateQueries({ queryKey: ['inventory'] });
            toast.success(next
                ? `Stock de "${product.name}" visible en la tienda`
                : `Stock de "${product.name}" oculto en la tienda`
            );
        } catch (e) {
            toast.error('Error al cambiar visibilidad del stock');
        } finally {
            setTogglingStockVisibleId(null);
        }
    }, [queryClient, user?.activeStoreId]);

    const handleTogglePromotion = useCallback(async (product: Product) => {
        const next = !product.on_promotion;
        setTogglingPromotionId(product.id);
        try {
            // PUERTA DE INVENTARIO (PILOT-002): update con filtro id+tienda y
            // autorización server-side (mismo flag, misma semántica local).
            await apiFetch('/api/inventory/stock/products/visibility', {
                method: 'PATCH',
                body: JSON.stringify({
                    productId: product.id,
                    storeId: product.store_id ?? user?.activeStoreId,
                    flags: { on_promotion: next },
                }),
            });
            queryClient.invalidateQueries({ queryKey: ['products'] });
            queryClient.invalidateQueries({ queryKey: ['inventory'] });
            toast.success(next
                ? `"${product.name}" marcado en promoción`
                : `"${product.name}" quitado de promoción`
            );
        } catch (e) {
            toast.error('Error al cambiar estado de promoción');
        } finally {
            setTogglingPromotionId(null);
        }
    }, [queryClient, user?.activeStoreId]);

    // ── Edit Product Modal handlers (shared with CatalogView) ──────────────────
    // These three handlers are intentionally an exact mirror of CatalogView's
    // implementation so the UX is identical across tabs. If you change one,
    // change the other.
    const handleOpenEdit = (product: Product) => {
        setEditingProduct(product);
        setEditForm({
            name: product.name || '',
            sku: product.sku || '',
            category: product.category || '',
            // MISIÓN TIPO-DE-ARTÍCULO: hidratar la naturaleza real del artículo
            // (llega vía get_paginated_products_v2 tras 20261020000001).
            is_service: (product as any).is_service === true,
            // CP-OPERATIONAL-CLASS-001: hidratar la clasificación operativa real
            // (20261108150000). NULL = «Sin clasificar» — estado real visible.
            operational_class: (product as any).operational_class ?? null,
            price: product.price || 0,
            precio_empresa: product.precio_empresa || 0,
            precio_empresa_currency: (product as any).precio_empresa_currency || product.price_currency || 'CUP',
            cost_price: product.cost_price || 0,
            unit_of_measure: product.unit_of_measure || 'unidad',
            description: product.description || '',
            price_currency: (product as any).price_currency || 'CUP',
            barcode: (product as any).barcode || '',
            barcode_type: (product as any).barcode_type || 'EAN13',
            visible_en_tienda: (product as any).visible_en_tienda ?? false,
            price_visible: (product as any).price_visible ?? true,
            stock_visible: (product as any).stock_visible ?? true,
            on_promotion: (product as any).on_promotion ?? false,
        });
        setEditImage(null);
        setEditImagePreview(product.public_image_url || product.image_url || null);
        setEditVariants(product.product_variants || []);
        setShowEditVariants(false);
    };

    const handleCloseEdit = () => {
        setEditingProduct(null);
        setEditImage(null);
        setEditImagePreview(null);
        setEditVariants([]);
        setShowEditVariants(false);
    };

    const handleSaveEdit = async () => {
        if (!editingProduct?.id) return;
        try {
            const editPayload = {
                id: editingProduct.id,
                name: editForm.name,
                sku: editForm.sku,
                category: editForm.category || null,
                // MISIÓN TIPO-DE-ARTÍCULO: persistir la naturaleza del artículo.
                is_service: editForm.is_service === true,
                // CP-OPERATIONAL-CLASS-001: persistir la clasificación operativa
                // (NULL = Sin clasificar; el histórico nunca cambia por sí solo).
                operational_class: editForm.operational_class ?? null,
                price: editForm.price,
                precio_empresa: editForm.precio_empresa || null,
                precio_empresa_currency: editForm.precio_empresa > 0 ? (editForm.precio_empresa_currency || editForm.price_currency || 'CUP') : null,
                cost_price: editForm.cost_price,
                unit_of_measure: editForm.unit_of_measure,
                description: editForm.description || null,
                price_currency: editForm.price_currency || 'CUP',
                visible_en_tienda: editForm.visible_en_tienda,
                price_visible: editForm.price_visible,
                stock_visible: editForm.stock_visible,
                on_promotion: editForm.on_promotion,
                ...(editForm.barcode && editForm.barcode.trim() ? {
                    barcode: editForm.barcode.trim(),
                    barcode_type: editForm.barcode_type || 'EAN13',
                } : {}),
            };
            await updateProductMutation.mutateAsync(editPayload);
            if (editImage) {
                setIsUploadingEditImage(true);
                try {
                    const compressed = await compressImage(editImage);
                    const newFileName = await catalogService.uploadProductImage(editingProduct.id, compressed);
                    const newPublicUrl = getSupabaseUrl('product-images', newFileName);
                    queryClient.invalidateQueries({ queryKey: ['catalog-products-v2'] });
                    queryClient.invalidateQueries({ queryKey: ['inventory'] });
                    queryClient.invalidateQueries({ queryKey: ['products'] });
                } catch { } finally { setIsUploadingEditImage(false); }
            }
            toast.success('Producto actualizado con éxito');
            handleCloseEdit();
        } catch (err: unknown) {
            toast.error(err instanceof Error ? err.message : 'Error al guardar');
        }
    };

    // Bulk visibility toggle
    const handleBulkVisibility = useCallback(async (visible: boolean) => {
        const targets = filteredProducts;
        if (targets.length === 0) {
            toast.info('No hay productos en la vista actual para aplicar el cambio.');
            return;
        }

        setBulkToggling(true);
        const targetIds = targets.map(p => p.id);

        // Optimistic: apply to all filtered products via local state
        const newOverrides: Record<string, boolean> = {};
        targetIds.forEach(id => { newOverrides[id] = visible; });
        setVisibilityOverrides(prev => ({ ...prev, ...newOverrides }));

        try {
            // PUERTA DE INVENTARIO (PILOT-002): un único update masivo con filtro
            // de tienda en el origen y auditoría server-side por producto (nuevo:
            // antes el bulk no auditaba). Tope de lote de la puerta: 500.
            await apiFetch('/api/inventory/stock/products/visibility/bulk', {
                method: 'POST',
                body: JSON.stringify({
                    storeId: user?.activeStoreId,
                    productIds: targetIds,
                    flags: { visible_en_tienda: visible },
                }),
            });

            // Do NOT invalidate inventory query
            queryClient.invalidateQueries({ queryKey: ['products'] });

            toast.success(
                visible
                    ? `${targets.length} producto(s) ahora visible(s) en la tienda pública`
                    : `${targets.length} producto(s) ocultado(s) de la tienda pública`
            );
        } catch (err: unknown) {
            // Revert all on error
            setVisibilityOverrides(prev => {
                const next = { ...prev };
                targetIds.forEach(id => delete next[id]);
                return next;
            });
            toast.error('Error masivo al actualizar visibilidad: ' + (err instanceof Error ? err.message : String(err)));
        } finally {
            setBulkToggling(false);
        }
    }, [filteredProducts, queryClient, user?.activeStoreId]);

    // FIX-BULK: Bulk toggle para price_visible, stock_visible, on_promotion
    const handleBulkField = useCallback(async (field: 'price_visible' | 'stock_visible' | 'on_promotion', value: boolean) => {
        const targets = filteredProducts;
        if (targets.length === 0) {
            toast.info('No hay productos en la vista actual para aplicar el cambio.');
            return;
        }

        setBulkToggling(true);
        const targetIds = targets.map(p => p.id);

        try {
            // PUERTA DE INVENTARIO (PILOT-002): update masivo server-side con
            // filtro de tienda en el origen (mismo flag, misma semántica).
            await apiFetch('/api/inventory/stock/products/visibility/bulk', {
                method: 'POST',
                body: JSON.stringify({
                    storeId: user?.activeStoreId,
                    productIds: targetIds,
                    flags: { [field]: value },
                }),
            });

            queryClient.invalidateQueries({ queryKey: ['products'] });

            const fieldLabels: Record<string, string> = {
                price_visible: value ? 'precio visible' : 'precio oculto',
                stock_visible: value ? 'stock visible' : 'stock oculto',
                on_promotion: value ? 'promoción activada' : 'promoción desactivada',
            };
            toast.success(`${targets.length} producto(s) — ${fieldLabels[field]}`);
        } catch (err: unknown) {
            toast.error('Error masivo: ' + (err instanceof Error ? err.message : String(err)));
        } finally {
            setBulkToggling(false);
        }
    }, [filteredProducts, queryClient, user?.activeStoreId]);

    const handleConfirmAdjustment = async (adjustmentData: {
        quantityDelta: number;
        unitCostAdjustment: number | null;
        reason: string;
        operationDate?: string;
    }) => {
        if (!adjustingProduct) return;

        if (!user?.activeStoreId || !user?.id) {
            throw new Error('Sesión no válida o tienda no seleccionada. Por favor, reincie sesión.');
        }

        await adjustStock({
            productId: adjustingProduct.id,
            storeId: user.activeStoreId,
            userId: user.id,
            ...adjustmentData
        });

        toast.success('Inventario ajustado correctamente');
    };

    if (currentView === 'reception') {
        return (
            <ProductReceptionView
              onCancel={() => { setCurrentView('inventory'); setPreselectedProduct(null); }}
              preselectedProduct={preselectedProduct}
            />
        );
    }

    return (
        <div>
            {/* Tabs internas: Stock | Catálogo | Trazabilidad — actúan como header */}
            <div className="flex border-b border-border bg-card rounded-t-xl overflow-hidden" role="tablist">
                {([
                  { id: 'stock', label: 'Stock Actual' },
                  { id: 'catalog', label: 'Catálogo' },
                  { id: 'trazabilidad', label: 'Trazabilidad' },
                ] as const).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={inventoryTab === tab.id}
                    onClick={() => setInventoryTab(tab.id)}
                    className={cn(
                      "flex-1 py-2.5 px-4 text-xs font-black uppercase tracking-widest transition-colors border-b-2 -mb-px",
                      inventoryTab === tab.id
                        ? "border-primary text-primary bg-primary/5"
                        : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/30",
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
            </div>

            {/* Render según tab seleccionada */}
            {inventoryTab === 'catalog' ? (
                <CatalogView />
            ) : inventoryTab === 'trazabilidad' ? (
                <StockHistoryView />
            ) : (
            <div className="space-y-1">
            {/* Contenido de Stock Actual — SearchBar pegado a tabs */}
                <SearchBar
                    value={searchTerm}
                    onChange={setSearchTerm}
                    placeholder="Buscar por nombre o SKU en inventario..."
                    aria-label="Buscar productos en el inventario por nombre o código SKU"
                    className="!space-y-0 [&_input]:!text-base [&_input]:!py-3 [&_input]:!pl-12 [&_input]:!pr-12 [&_input]:rounded-xl [&_input]:border-primary/20 [&_input]:bg-card [&_input]:shadow-sm [&_input]:focus:border-primary [&_input]:focus:ring-2 [&_input]:focus:ring-primary/15"
                />

                {/* Search config moved to a modal — chips for active filters + button row */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                    {/* Left: Filters button + active filter chips */}
                    <div className="flex items-center gap-2 flex-wrap">
                        <button
                            type="button"
                            onClick={() => setShowSearchConfig(true)}
                            className={cn(
                                "inline-flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-xl border text-xs font-bold uppercase transition-all active:scale-95",
                                activeFilterCount > 0
                                    ? "border-primary/30 bg-primary/10 text-primary"
                                    : "border-border bg-card text-muted-foreground hover:bg-muted/50"
                            )}
                            aria-label="Configurar filtros de búsqueda"
                        >
                            <SlidersHorizontal className="w-4 h-4" />
                            Filtros
                            {activeFilterCount > 0 && (
                                <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-[10px] font-black">
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>

                        {/* CP-INVENTORY-UNIT-VALUE-TO-STOCK-AMOUNT-001 — Selector de
                            visualización (junto al botón Filtros, misma barra). Segmentado
                            estilo ViewSwitcher: Unitario (default) ↔ Importe. Solo cambia
                            la presentación monetaria; no recarga datos ni toca filtros. */}
                        <div
                            className="flex items-center p-1 bg-muted/50 rounded-xl border border-border shadow-sm"
                            role="group"
                            aria-label="Visualización de precios y costos"
                        >
                            <span className="pl-2 pr-1 text-[10px] font-black uppercase tracking-widest text-muted-foreground hidden md:inline">
                                Visualización
                            </span>
                            {([
                                { key: 'unitario', label: 'Unitario' },
                                { key: 'importe', label: 'Importe' },
                            ] as const).map(opt => (
                                <button
                                    key={opt.key}
                                    type="button"
                                    onClick={() => setDisplayMode(opt.key)}
                                    aria-pressed={displayMode === opt.key}
                                    title={opt.key === 'unitario'
                                        ? 'Valores por unidad (comportamiento actual)'
                                        : 'Existencia actual × valor unitario por producto'}
                                    className={cn(
                                        'px-2.5 py-1.5 min-h-[32px] rounded-lg text-[10px] font-black uppercase tracking-wider transition-all active:scale-95',
                                        displayMode === opt.key
                                            ? 'bg-background text-primary shadow-sm'
                                            : 'text-muted-foreground hover:text-foreground'
                                    )}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>

                        {/* Quick filter chips — click X to clear individual filters */}
                        {selectedCategory && (
                            <button
                                type="button"
                                onClick={() => handleCategoryChange('')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[28px] rounded-full bg-primary/10 text-primary text-[10px] font-bold uppercase border border-primary/20 hover:bg-primary/15 transition-colors"
                                title="Quitar filtro de categoría"
                            >
                                {selectedCategory}
                                <X className="w-3 h-3" />
                            </button>
                        )}
                        {stockFilter !== 'with_stock' && (
                            <button
                                type="button"
                                onClick={() => setStockFilter('with_stock')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[28px] rounded-full bg-primary/10 text-primary text-[10px] font-bold uppercase border border-primary/20 hover:bg-primary/15 transition-colors"
                                title="Quitar filtro de stock"
                            >
                                Stock: {stockFilter === 'all' ? 'Todos' : stockFilter === 'normal' ? 'Normal' : stockFilter === 'low' ? 'Bajo' : 'Agotado'}
                                <X className="w-3 h-3" />
                            </button>
                        )}
                        {fcFilter !== 'all' && (
                            <button
                                type="button"
                                onClick={() => setFcFilter('all')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[28px] rounded-full bg-primary/10 text-primary text-[10px] font-bold uppercase border border-primary/20 hover:bg-primary/15 transition-colors"
                                title="Quitar filtro de FC"
                            >
                                FC: {fcFilter === 'vigente' ? 'Vigente' : fcFilter === 'pendiente' ? 'Pendiente' : 'Sin FC'}
                                <X className="w-3 h-3" />
                            </button>
                        )}

                        {/* Salud del inventario — botón que abre modal con KPIs + alertas */}
                        <button
                            type="button"
                            onClick={() => setShowSaludInventario(true)}
                            className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-xl border border-border bg-card text-muted-foreground hover:bg-muted/50 text-xs font-bold uppercase transition-all active:scale-95"
                            aria-label="Ver salud del inventario"
                        >
                            <HeartPulse className="w-4 h-4" />
                            <span className="hidden sm:inline">Salud del inventario</span>
                            <span className="sm:hidden">Salud</span>
                            {stockAlerts.length > 0 && (
                                <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-destructive text-destructive-foreground text-[10px] font-black">
                                    {stockAlerts.length}
                                </span>
                            )}
                        </button>

                        {/* Ficha de costo (FC) — botón que abre modal con coverage */}
                        <button
                            type="button"
                            onClick={() => setShowFCModal(true)}
                            className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-xl border border-border bg-card text-muted-foreground hover:bg-muted/50 text-xs font-bold uppercase transition-all active:scale-95"
                            aria-label="Ficha de costo (FC)"
                            title="Ficha de costo"
                        >
                            <FileText className="w-4 h-4" />
                            FC
                            {fcCoverage.total > 0 && (
                                <span className={cn(
                                    "inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-black",
                                    fcCoverage.coverage >= 50
                                        ? "bg-success/20 text-success"
                                        : "bg-warning/20 text-warning"
                                )}>
                                    {fcCoverage.vigente}/{fcCoverage.total}
                                </span>
                            )}
                        </button>
                    </div>

                    {/* Right: ViewSwitcher + ActionMenu */}
                    <div className="flex items-center gap-2">
                        <ViewSwitcher
                            currentView={layoutMode === 'card' ? 'grid' : 'table'}
                            onViewChange={(v) => setLayoutMode(v === 'grid' ? 'card' : 'table')}
                        />
                        {!isMobile && (
                            <ActionMenu actions={actions} position="top" />
                        )}
                    </div>
                </div>

            {/* Salud del inventario y FC Coverage ya NO ocupan espacio permanente.
                Se acceden mediante botones que abren modales más arriba. */}

            <div className={cn(isPending && "opacity-50 transition-opacity")} role="list" aria-label="Lista de productos del inventario">
                <StateRenderer
                    isLoading={isLoading}
                    error={error as Error | null}
                    onRetry={refetchInventoryQuery as () => void}
                    data={filteredProducts}
                    emptyComponent={
                        <EmptyInventoryComponent
                            filtered={hasActiveInventoryFilters}
                            onClearFilters={handleClearInventoryFilters}
                        />
                    }
                    loadingComponent={<InventoryLoadingSkeleton layoutMode={layoutMode} />}
                >
                    {(loadedProducts) => (
                        layoutMode === 'card' ? (
                            <InventoryCardView
                                products={loadedProducts}
                                loadMore={fetchMoreProducts}
                                hasMore={hasNextPage}
                                isLoading={isFetchingNextPage}
                                displayMode={displayMode}
                                onAdjust={handleAdjustProduct}
                                onEdit={handleOpenEdit}
                                onViewKardex={setKardexProduct}
                                fcStatusMap={fcStatusMap}
                                onViewFC={handleViewFC}
                                onToggleVisible={handleToggleVisible}
                                isTogglingVisible={togglingVisibleId}
                                onTogglePriceVisible={handleTogglePriceVisible}
                                isTogglingPriceVisible={togglingPriceVisibleId}
                                onToggleStockVisible={handleToggleStockVisible}
                                isTogglingStockVisible={togglingStockVisibleId}
                                onTogglePromotion={handleTogglePromotion}
                                isTogglingPromotion={togglingPromotionId}
                            />
                        ) : isMobile ? (
                            // FIX (2026-07-22): tabla compacta REAL para móvil.
                            // InventoryTableView usa table-to-cards CSS que convierte filas
                            // en tarjetas apiladas (no es tabla). InventoryMobileTable es una
                            // tabla de verdad con 3 columnas fijas (Producto | Stock | Precio)
                            // y acciones expandibles inline al hacer tap en la fila.
                            <InventoryMobileTable
                                products={loadedProducts}
                                loadMore={fetchMoreProducts}
                                hasMore={hasNextPage}
                                isLoading={isFetchingNextPage}
                                displayMode={displayMode}
                                onAdjust={handleAdjustProduct}
                                onEdit={handleOpenEdit}
                                onViewKardex={setKardexProduct}
                                onToggleVisible={handleToggleVisible}
                                isTogglingVisible={togglingVisibleId}
                                onTogglePriceVisible={handleTogglePriceVisible}
                                isTogglingPriceVisible={togglingPriceVisibleId}
                                onToggleStockVisible={handleToggleStockVisible}
                                isTogglingStockVisible={togglingStockVisibleId}
                                onTogglePromotion={handleTogglePromotion}
                                isTogglingPromotion={togglingPromotionId}
                                fcStatusMap={fcStatusMap}
                                fcResolutionMap={fcResolutionMap}
                                onViewFC={handleViewFC}
                            />
                        ) : (
                            <InventoryTableView
                                products={loadedProducts}
                                loadMore={fetchMoreProducts}
                                hasMore={hasNextPage}
                                isLoading={isFetchingNextPage}
                                displayMode={displayMode}
                                onAdjust={handleAdjustProduct}
                                onEdit={handleOpenEdit}
                                onViewKardex={setKardexProduct}
                                onToggleVisible={handleToggleVisible}
                                isTogglingVisible={togglingVisibleId}
                                onTogglePriceVisible={handleTogglePriceVisible}
                                isTogglingPriceVisible={togglingPriceVisibleId}
                                onToggleStockVisible={handleToggleStockVisible}
                                isTogglingStockVisible={togglingStockVisibleId}
                                onTogglePromotion={handleTogglePromotion}
                                isTogglingPromotion={togglingPromotionId}
                                fcStatusMap={fcStatusMap}
                                fcResolutionMap={fcResolutionMap}
                                onViewFC={handleViewFC}
                            />
                        )
                    )}
                </StateRenderer>
            </div>

            {adjustingProduct && (
                <InventoryAdjustmentModal
                    product={adjustingProduct}
                    isOpen={!!adjustingProduct}
                    onClose={() => setAdjustingProduct(null)}
                    onConfirm={handleConfirmAdjustment}
                />
            )}

            <KardexModal
                product={kardexProduct}
                isOpen={!!kardexProduct}
                onClose={() => setKardexProduct(null)}
            />

            <ABCAnalysisModal
                products={products}
                isOpen={showABC}
                onClose={() => setShowABC(false)}
            />

            {/* F4: Product Cost Analysis Modal */}
            <ProductCostAnalysisModal
                isOpen={!!costAnalysisProduct}
                onClose={() => setCostAnalysisProduct(null)}
                productId={costAnalysisProduct?.id || ''}
                productName={costAnalysisProduct?.name || ''}
                storeId={user?.activeStoreId}
                products={products.map(p => ({ id: p.id, name: p.name }))}
                onProductChange={(p) => setCostAnalysisProduct(p as any)}
            />

            {isMobile && (
                <ActionMenu
                    actions={actions}
                    position="bottom"
                />
            )}

            {stockAlerts.length > 0 && (
                <StockAlertsPanel
                    alerts={stockAlerts}
                    isOpen={isAlertsPanelOpen}
                    onClose={() => setIsAlertsPanelOpen(false)}
                    onReceive={(product) => {
                        setIsAlertsPanelOpen(false);
                        setPreselectedProduct(product);
                        setCurrentView('reception');
                    }}
                />
            )}

            {/* FC Preview Modal — FC-USR-TEMPLATE: también pasa costSheetId y
                template_id de la FC activa (para Cambiar/Desconectar y marcar
                la plantilla «Actual» en el selector) */}
            {selectedFCProduct && (
                <FCPreviewModal
                    open={!!selectedFCProduct}
                    onClose={() => setSelectedFCProduct(null)}
                    productId={selectedFCProduct.id}
                    productName={selectedFCProduct.name}
                    storeId={selectedFCProduct.store_id ?? user?.activeStoreId ?? ''}
                    fcStatus={getFCStatus(selectedFCProduct.id)}
                    costSheetId={(() => {
                        const info = fcInfoMap.get(selectedFCProduct.id);
                        if (info?.resolution.status === 'existing') return info.resolution.costSheet.id;
                        return null;
                    })()}
                    currentTemplateId={(() => {
                        const info = fcInfoMap.get(selectedFCProduct.id);
                        if (info?.resolution.status === 'existing') return info.resolution.costSheet.template_id;
                        return null;
                    })()}
                />
            )}

            {/* Edit Product Modal — reuses the SAME editor as CatalogView so the user
                gets identical UX from both tabs. Wired via onEdit on each inventory view. */}
            {editingProduct && (
                <EditProductModal
                    product={editingProduct}
                    onClose={handleCloseEdit}
                    onSave={handleSaveEdit}
                    isSaving={updateProductMutation.isPending}
                    isUploadingImage={isUploadingEditImage}
                    editForm={editForm}
                    onFormChange={setEditForm}
                    editImagePreview={editImagePreview}
                    editImage={editImage}
                    onImageSelect={(file) => {
                        setEditImage(file);
                        if (editImagePreview) URL.revokeObjectURL(editImagePreview);
                        setEditImagePreview(URL.createObjectURL(file));
                    }}
                    onRemoveImage={() => {
                        setEditImage(null);
                        if (editImagePreview) URL.revokeObjectURL(editImagePreview);
                        setEditImagePreview(null);
                    }}
                    editVariants={editVariants}
                    onVariantsChange={setEditVariants}
                    showVariants={showEditVariants}
                    onToggleVariants={() => setShowEditVariants(!showEditVariants)}
                    onSaveVariant={() => {}}
                    onRemoveVariant={() => {}}
                    onAddVariant={() => {}}
                    onUpdateVariant={() => {}}
                />
            )}

            {/* Search Config Modal — replaces the inline collapsible panel that used
                to live inside <SearchBar showSettings>. Contains categorías, filtro
                de stock y acciones masivas. Same controls, different container. */}
            <BaseModal
                open={showSearchConfig}
                onOpenChange={setShowSearchConfig}
                title="Configurar Búsqueda"
                description="Filtra por categoría, estado de stock y aplica acciones masivas a los productos en vista."
                maxWidth="sm:max-w-2xl"
                footer={
                    <div className="flex items-center justify-between gap-2">
                        <button
                            type="button"
                            onClick={() => {
                                setSelectedCategory('');
                                setStockFilter('with_stock');
                                setFcFilter('all');
                            }}
                            className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-xl border border-border bg-card text-muted-foreground hover:bg-muted/50 transition-colors text-xs font-bold uppercase"
                            disabled={activeFilterCount === 0}
                            aria-label="Limpiar todos los filtros"
                        >
                            <X className="w-4 h-4" />
                            Limpiar filtros
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowSearchConfig(false)}
                            className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 transition-colors text-xs font-bold uppercase"
                        >
                            <CheckCircle2 className="w-4 h-4" />
                            Listo
                        </button>
                    </div>
                }
            >
                <div className="space-y-5 p-1">
                    {/* Categorías */}
                    <div>
                        <label className="text-xs font-black text-muted-foreground uppercase mb-2 block">Categorías</label>
                        <CategoryChips
                            categories={uniqueCategories.filter((c): c is string => Boolean(c))}
                            selectedCategory={selectedCategory}
                            onCategoryChange={handleCategoryChange}
                        />
                    </div>

                    {/* Filtro de stock */}
                    <div>
                        <label className="text-xs font-black text-muted-foreground uppercase mb-2 block">Estado de Stock</label>
                        <div className="flex items-center gap-1 flex-wrap">
                            {([
                                { key: 'with_stock', label: 'Con stock', title: 'Mostrar solo productos con stock (default)' },
                                { key: 'all', label: 'Todos', title: 'Mostrar todos los productos' },
                                { key: 'normal', label: 'Normal', title: 'Productos con stock normal' },
                                { key: 'low', label: 'Bajo', title: 'Stock Bajo — por debajo del mínimo' },
                                { key: 'out', label: 'Agotado', title: 'Agotados — sin existencias' },
                            ] as const).map(opt => (
                                <button
                                    key={opt.key}
                                    type="button"
                                    onClick={() => setStockFilter(opt.key)}
                                    title={opt.title}
                                    aria-label={opt.title}
                                    className={cn(
                                        'px-2.5 py-1 min-h-[28px] rounded-full text-[10px] font-bold uppercase border transition-all active:scale-95',
                                        stockFilter === opt.key
                                            ? 'bg-primary text-primary-foreground border-primary'
                                            : 'bg-muted/50 text-muted-foreground border-border hover:bg-muted'
                                    )}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Acciones masivas (bulk) */}
                    <div>
                        <label className="text-xs font-black text-muted-foreground uppercase mb-2 block">Acciones Masivas ({filteredProducts.length} productos)</label>
                        <div className="flex items-center gap-1 flex-wrap">
                            {/* Visibilidad tienda pública */}
                            <button type="button" onClick={() => handleBulkVisibility(true)} disabled={bulkToggling || filteredProducts.length === 0}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all active:scale-95 disabled:opacity-50 bg-success/90 border-success/30 text-white dark:text-black hover:bg-success"
                                title={`Mostrar ${filteredProducts.length} producto(s) en la tienda pública`}>
                                {bulkToggling ? <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" /> : <Eye className="w-4 h-4" />}
                            </button>
                            <button type="button" onClick={() => handleBulkVisibility(false)} disabled={bulkToggling || filteredProducts.length === 0}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all active:scale-95 disabled:opacity-50 bg-destructive/10 border-destructive/20 text-destructive hover:bg-destructive/20"
                                title={`Ocultar ${filteredProducts.length} producto(s) de la tienda pública`}>
                                {bulkToggling ? <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" /> : <EyeOff className="w-4 h-4" />}
                            </button>
                            <span className="w-px h-5 bg-border mx-1" />
                            {/* Precio visible */}
                            <button type="button" onClick={() => handleBulkField('price_visible', true)} disabled={bulkToggling || filteredProducts.length === 0}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all active:scale-95 disabled:opacity-50 bg-success/90 border-success/30 text-white dark:text-black hover:bg-success"
                                title={`Mostrar precio en ${filteredProducts.length} producto(s)`}>
                                {bulkToggling ? <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" /> : <DollarSign className="w-4 h-4" />}
                            </button>
                            <button type="button" onClick={() => handleBulkField('price_visible', false)} disabled={bulkToggling || filteredProducts.length === 0}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all active:scale-95 disabled:opacity-50 bg-destructive/10 border-destructive/20 text-destructive hover:bg-destructive/20"
                                title={`Ocultar precio en ${filteredProducts.length} producto(s)`}>
                                {bulkToggling ? <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" /> : <DollarSign className="w-4 h-4 line-through opacity-60" />}
                            </button>
                            <span className="w-px h-5 bg-border mx-1" />
                            {/* Stock visible */}
                            <button type="button" onClick={() => handleBulkField('stock_visible', true)} disabled={bulkToggling || filteredProducts.length === 0}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all active:scale-95 disabled:opacity-50 bg-success/90 border-success/30 text-white dark:text-black hover:bg-success"
                                title={`Mostrar stock en ${filteredProducts.length} producto(s)`}>
                                {bulkToggling ? <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" /> : <Package className="w-4 h-4" />}
                            </button>
                            <button type="button" onClick={() => handleBulkField('stock_visible', false)} disabled={bulkToggling || filteredProducts.length === 0}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all active:scale-95 disabled:opacity-50 bg-destructive/10 border-destructive/20 text-destructive hover:bg-destructive/20"
                                title={`Ocultar stock en ${filteredProducts.length} producto(s)`}>
                                {bulkToggling ? <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" /> : <Package className="w-4 h-4 line-through opacity-60" />}
                            </button>
                            <span className="w-px h-5 bg-border mx-1" />
                            {/* Promoción */}
                            <button type="button" onClick={() => handleBulkField('on_promotion', true)} disabled={bulkToggling || filteredProducts.length === 0}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all active:scale-95 disabled:opacity-50 bg-amber-500 border-amber-400/30 text-white hover:bg-amber-600"
                                title={`Activar promoción en ${filteredProducts.length} producto(s)`}>
                                {bulkToggling ? <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" /> : <Tag className="w-4 h-4" />}
                            </button>
                            <button type="button" onClick={() => handleBulkField('on_promotion', false)} disabled={bulkToggling || filteredProducts.length === 0}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all active:scale-95 disabled:opacity-50 bg-muted border-border text-muted-foreground hover:bg-muted/70"
                                title={`Desactivar promoción en ${filteredProducts.length} producto(s)`}>
                                {bulkToggling ? <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" /> : <Tag className="w-4 h-4 opacity-40" />}
                            </button>
                        </div>
                    </div>
                </div>
            </BaseModal>

            {/* Modal: Salud del inventario — panel de análisis con jerarquía visual clara */}
            <BaseModal
                open={showSaludInventario}
                onOpenChange={(open) => setShowSaludInventario(open)}
                title="Salud del inventario"
                maxWidth="sm:max-w-4xl"
            >
                <div className="space-y-6 max-h-[75vh] overflow-y-auto">
                    {/* NIVEL 1: Resumen visual de salud global — aparece PRIMERO */}
                    {products.length > 0 && (() => {
                        const validProducts = products.filter(p => p.id && p.id.length > 0);
                        const total = validProducts.length;
                        const healthy = validProducts.filter(p => (p.stock_current || 0) > (p.min_stock || 0)).length;
                        const healthPercent = total > 0 ? Math.round((healthy / total) * 100) : 100;
                        const status = healthPercent >= 80 ? 'Saludable' : healthPercent >= 50 ? 'Atención requerida' : 'Crítico';
                        const statusColor = healthPercent >= 80 ? 'text-success' : healthPercent >= 50 ? 'text-warning' : 'text-destructive';
                        const barColor = healthPercent >= 80 ? 'bg-success' : healthPercent >= 50 ? 'bg-warning' : 'bg-destructive';
                        return (
                            <div className="text-center py-6 px-4 rounded-2xl bg-gradient-to-b from-muted/30 to-transparent border border-border">
                                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground mb-2">Salud del Inventario</p>
                                <p className={cn('text-5xl font-black tabular-nums mb-3', statusColor)}>{healthPercent}%</p>
                                <div className="max-w-[300px] mx-auto h-3 rounded-full bg-muted/50 overflow-hidden mb-3">
                                    <div className={cn('h-full rounded-full transition-all duration-700', barColor)} style={{ width: `${healthPercent}%` }} />
                                </div>
                                <p className={cn('text-sm font-black uppercase tracking-widest', statusColor)}>{status}</p>
                                <p className="text-xs text-muted-foreground mt-1">{healthy} de {total} productos con stock saludable</p>
                            </div>
                        );
                    })()}

                    {/* NIVEL 2: Tarjetas de detalle KPI */}
                    {products.length > 0 && (
                        <InventoryKPIs products={products} fcCoverage={fcCoverage} className="[&>button]:hidden [&>div]:!grid-rows-[1fr] [&>div]:!opacity-100 [&>div]:!pointer-events-auto" />
                    )}

                    {/* NIVEL 3: Alertas de stock — INLINE, no slide-in panel */}
                    {stockAlerts.length > 0 ? (
                        <div className="space-y-2">
                            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Alertas de Stock</p>
                            <div className="space-y-2">
                                {stockAlerts.map(alert => (
                                    <div
                                        key={alert.product.id}
                                        className={cn(
                                            'p-3 rounded-xl border flex items-center justify-between gap-2',
                                            alert.severity === 'critical'
                                                ? 'bg-destructive/5 border-destructive/20'
                                                : 'bg-warning/5 border-warning/20'
                                        )}
                                    >
                                        <div className="flex items-center gap-2 min-w-0">
                                            <Package className={cn(
                                                'w-4 h-4 shrink-0',
                                                alert.severity === 'critical' ? 'text-destructive' : 'text-warning'
                                            )} />
                                            <div className="min-w-0">
                                                <p className="font-bold text-xs uppercase tracking-tight line-clamp-1">{alert.product.name}</p>
                                                <p className="text-[10px] text-muted-foreground">
                                                    Stock: <strong className="tabular-nums">{alert.currentStock}</strong>
                                                    {alert.minStock > 0 && <span> / Mín: <strong className="tabular-nums">{alert.minStock}</strong></span>}
                                                </p>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <span className={cn(
                                                'text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded',
                                                alert.severity === 'critical'
                                                    ? 'bg-destructive/10 text-destructive'
                                                    : 'bg-warning/10 text-warning'
                                            )}>
                                                {alert.severity === 'critical' ? 'Agotado' : 'En mínimo'}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setShowSaludInventario(false);
                                                    setPreselectedProduct(alert.product);
                                                    setCurrentView('reception');
                                                }}
                                                className="flex items-center gap-1 text-xs font-black uppercase tracking-widest text-primary hover:underline min-h-[44px] px-2"
                                                aria-label={`Recibir mercancía para ${alert.product.name}`}
                                            >
                                                Recibir
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div className="text-center py-4 text-muted-foreground">
                            <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-success/50" />
                            <p className="text-xs font-bold uppercase tracking-widest">Sin alertas de stock</p>
                        </div>
                    )}
                </div>
            </BaseModal>

            {/* Modal: Ficha de costo (FC) — contenido directo, SIN abanico/accordion */}
            <BaseModal
                open={showFCModal}
                onOpenChange={(open) => setShowFCModal(open)}
                title="Ficha de costo (FC)"
                maxWidth="sm:max-w-2xl"
            >
                <div className="space-y-4 max-h-[75vh] overflow-y-auto">
                    {fcCoverage.total > 0 ? (
                        <>
                            {/* Resumen de cobertura FC — mostrado DIRECTAMENTE, sin accordion */}
                            <div className="space-y-3">
                                {/* Barra de cobertura */}
                                <FCCoverageBar
                                    vigente={fcCoverage.vigente}
                                    pendiente={fcCoverage.pendiente}
                                    sin_fc={fcCoverage.sin_fc}
                                    total={fcCoverage.total}
                                    coverage={fcCoverage.coverage}
                                />
                                {/* Resumen textual */}
                                <div className="flex items-center justify-between text-xs">
                                    <span className="text-muted-foreground">
                                        {fcCoverage.vigente} vigente · {fcCoverage.pendiente} pendiente · {fcCoverage.sin_fc} sin FC
                                    </span>
                                    <span className={cn(
                                        'font-black',
                                        fcCoverage.coverage >= 80 ? 'text-success' : fcCoverage.coverage >= 50 ? 'text-warning' : 'text-destructive'
                                    )}>
                                        {fcCoverage.coverage.toFixed(1)}% cobertura
                                    </span>
                                </div>
                            </div>

                            {/* Filtros FC — chips directos, NO dentro de un accordion */}
                            <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-border">
                                <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground shrink-0 mr-1">Filtrar productos</span>
                                {[
                                    { key: 'all' as const, label: 'Todos', count: fcCoverage.total, dotColor: 'bg-primary' },
                                    { key: 'vigente' as const, label: 'Vigente', count: fcCoverage.vigente, dotColor: 'bg-success' },
                                    { key: 'pendiente' as const, label: 'Pendiente', count: fcCoverage.pendiente, dotColor: 'bg-warning' },
                                    { key: 'sin_fc' as const, label: 'Sin FC', count: fcCoverage.sin_fc, dotColor: 'bg-muted-foreground/30' },
                                ].map(opt => (
                                    <button
                                        key={opt.key}
                                        type="button"
                                        onClick={() => setFcFilter(opt.key)}
                                        className={cn(
                                            'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[10px] font-bold uppercase border transition-all active:scale-95',
                                            fcFilter === opt.key
                                                ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                                                : 'bg-muted/50 text-muted-foreground border-border hover:bg-muted'
                                        )}
                                    >
                                        <span className={cn('w-2 h-2 rounded-full', opt.dotColor)} />
                                        {opt.label}({opt.count})
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : (
                        <div className="text-center py-8 text-muted-foreground">
                            <FileText className="w-12 h-12 mx-auto mb-2 opacity-30" />
                            <p className="text-sm font-bold uppercase tracking-widest">Sin productos</p>
                            <p className="text-xs mt-1">No hay productos para mostrar cobertura de FC</p>
                        </div>
                    )}
                </div>
            </BaseModal>

            {/* B4-FIX: botón scroll-to-top de InventoryView eliminado — ahora hay uno global
                en TerminalShell (ScrollToTop) que escucha .terminal-content y funciona
                en todas las vistas. Antes había duplicación: este botón + el global se veían
                superpuestos en desktop, y este quedaba cortado por el tab bar en mobile. */}
            </div>
            )}
        </div>
    );
}
